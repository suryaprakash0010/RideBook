import crypto from 'crypto';
import Redis from 'ioredis';
import { config } from './config.js';

export const REDIS_KEYS = Object.freeze({
  DRIVERS_GEO: 'drivers:geo',
  driverHeartbeat: (id) => `driver:heartbeat:${id}`,
  driverMeta: (id) => `driver:meta:${id}`,
  h3CellDrivers: (cell) => `h3:cell:${cell}:drivers`,
  h3Surge: (cell) => `h3:surge:${cell}`,
  driverLock: (id) => `lock:driver:${id}`,
  rateLimit: (id) => `ratelimit:${id}`,
  orderTracking: (id) => `tracking:order:${id}`,
  parcelTracking: (awb) => `tracking:parcel:${awb}`,
  wsEvents: (room) => `ws:events:${room}`,
  WS_BROADCAST_CHANNEL: 'ws:broadcast',
});

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

export function createRedisClient(name = 'default', logger = null) {
  const client = new Redis(config.redis.url, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    retryStrategy(times) {
      return Math.min(times * 200, 3000);
    },
  });

  client.on('connect', () => {
    if (logger) logger.info({ redisClient: name }, 'Redis connected');
  });
  client.on('error', (err) => {
    if (logger) logger.error({ err, redisClient: name }, 'Redis error');
  });

  return client;
}

/**
 * Distributed lock via SET key token NX EX ttlSec.
 * Returns lock token if acquired, or null if already locked.
 */
export async function acquireDistributedLock(redis, key, ttlSec = config.timings.dispatchLockTtlSec) {
  const token = crypto.randomUUID();
  const result = await redis.set(key, token, 'NX', 'EX', ttlSec);
  return result === 'OK' ? token : null;
}

/**
 * Releases distributed lock atomically via Lua compare-and-delete.
 */
export async function releaseDistributedLock(redis, key, token) {
  if (!token) return false;
  const res = await redis.eval(RELEASE_LOCK_LUA, 1, key, token);
  return res === 1;
}

/**
 * Adds ±15% randomized jitter to TTL seconds to prevent Cache Stampede.
 */
export function jitterTtl(baseTtlSec, jitterRatio = 0.15) {
  const delta = Math.round(baseTtlSec * jitterRatio);
  const offset = Math.floor(Math.random() * (delta * 2 + 1)) - delta;
  return Math.max(5, baseTtlSec + offset);
}

/**
 * Cache-Aside helper with TTL jitter.
 */
export async function cacheAside(redis, key, baseTtlSec, fetcherFn) {
  const cached = await redis.get(key);
  if (cached) {
    return { data: JSON.parse(cached), cacheHit: true };
  }
  const fresh = await fetcherFn();
  if (fresh !== null && fresh !== undefined) {
    await redis.set(key, JSON.stringify(fresh), 'EX', jitterTtl(baseTtlSec));
  }
  return { data: fresh, cacheHit: false };
}

/**
 * Write-Through cache helper with TTL jitter.
 */
export async function writeThroughCache(redis, key, value, baseTtlSec) {
  await redis.set(key, JSON.stringify(value), 'EX', jitterTtl(baseTtlSec));
}
