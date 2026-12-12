import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const config = {
  env: process.env.NODE_ENV || 'development',
  logLevel: process.env.LOG_LEVEL || 'info',
  jwt: {
    secret: process.env.JWT_SECRET || 'ridebook_super_secret_dev_key_change_in_prod',
    expiresIn: process.env.JWT_EXPIRES_IN || '24h',
  },
  ports: {
    apiGateway: Number(process.env.API_GATEWAY_PORT || 4000),
    wsGateway1: Number(process.env.WS_GATEWAY_1_PORT || 4011),
    wsGateway2: Number(process.env.WS_GATEWAY_2_PORT || 4012),
    location: Number(process.env.LOCATION_SERVICE_PORT || 4020),
    dispatch: Number(process.env.DISPATCH_SERVICE_PORT || 4030),
    order: Number(process.env.ORDER_SERVICE_PORT || 4040),
    tracking: Number(process.env.TRACKING_SERVICE_PORT || 4050),
    notification: Number(process.env.NOTIFICATION_WORKER_PORT || 4060),
  },
  services: {
    location: process.env.LOCATION_SERVICE_URL || 'http://localhost:4020',
    dispatch: process.env.DISPATCH_SERVICE_URL || 'http://localhost:4030',
    order: process.env.ORDER_SERVICE_URL || 'http://localhost:4040',
    tracking: process.env.TRACKING_SERVICE_URL || 'http://localhost:4050',
    notification: process.env.NOTIFICATION_WORKER_URL || 'http://localhost:4060',
    wsGateway: process.env.WS_GATEWAY_URL || 'http://localhost:8080',
  },
  postgres: {
    connectionString:
      process.env.DATABASE_URL ||
      'postgresql://ridebook:ridebook_pass@localhost:5432/ridebook',
  },
  mongo: {
    uri: process.env.MONGO_URI || 'mongodb://localhost:27017/ridebook',
  },
  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
  },
  kafka: {
    brokers: (process.env.KAFKA_BROKERS || 'localhost:19092').split(','),
    clientId: process.env.KAFKA_CLIENT_ID || 'ridebook',
  },
  rabbitmq: {
    url: process.env.RABBITMQ_URL || 'amqp://ridebook:ridebook_pass@localhost:5672',
  },
  routing: {
    osrmBaseUrl: process.env.OSRM_BASE_URL || 'https://router.project-osrm.org',
    h3Resolution: Number(process.env.H3_RESOLUTION || 8),
  },
  timings: {
    driverHeartbeatTtlSec: Number(process.env.DRIVER_HEARTBEAT_TTL_SEC || 60),
    dispatchLockTtlSec: Number(process.env.DISPATCH_LOCK_TTL_SEC || 15),
    offerTimeoutMs: Number(process.env.OFFER_TIMEOUT_MS || 15000),
    unpaidCancelTimeoutMs: Number(process.env.UNPAID_CANCEL_TIMEOUT_MS || 600000),
    breadcrumbFlushIntervalMs: Number(process.env.BREADCRUMB_FLUSH_INTERVAL_MS || 30000),
    outboxPollIntervalMs: Number(process.env.OUTBOX_POLL_INTERVAL_MS || 1000),
  },
  gateway: {
    rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60000),
    rateLimitMaxRequests: Number(process.env.RATE_LIMIT_MAX_REQUESTS || 120),
    circuitBreakerTimeoutMs: Number(process.env.CIRCUIT_BREAKER_TIMEOUT_MS || 8000),
  },
};
