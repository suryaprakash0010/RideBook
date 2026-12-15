import express from 'express';
import cors from 'cors';
import {
  config,
  createLogger,
  createMetricsRegistry,
  createErrorHandler,
  registerGracefulShutdown,
  createRedisClient,
  REDIS_KEYS,
  connectMongo,
  disconnectMongo,
  createKafkaClient,
  ensureKafkaTopics,
  KAFKA_TOPICS,
  sendToKafkaDLT,
  getH3Cell,
  getH3Polygon,
  getH3Center,
} from '@ridebook/shared';
import { GeoWorkerPool } from './workerPool.js';
import { TripBreadcrumb } from './breadcrumbModel.js';

const SERVICE_NAME = 'location-service';
const PORT = Number(process.env.PORT || config.ports.location);
const logger = createLogger(SERVICE_NAME);
const metrics = createMetricsRegistry(SERVICE_NAME);

const redis = createRedisClient(SERVICE_NAME, logger);
const workerPool = new GeoWorkerPool();
const kafka = createKafkaClient(SERVICE_NAME);
const dltProducer = kafka.producer({ allowAutoTopicCreation: true });

// 3 independent Kafka consumer groups as required:
// 1) location-hotpath-cg (GPS hot path + breadcrumbs)
// 2) fraud-surge-cg (Fake-GPS fraud + H3 surge analysis)
// 3) live-ops-analytics-cg (Real-time ops throughput & active counts)
const hotpathConsumer = kafka.consumer({ groupId: 'location-hotpath-cg' });
const fraudSurgeConsumer = kafka.consumer({ groupId: 'fraud-surge-cg' });
const opsAnalyticsConsumer = kafka.consumer({ groupId: 'live-ops-analytics-cg' });

// Cold Path 30-second breadcrumb buffer: Map<orderId, { driverId, points[] }>
const breadcrumbBuffer = new Map();
const recentAnomalies = [];
const opsAnalytics = {
  gpsPingsProcessed: 0,
  orderEventsProcessed: 0,
  anomaliesDetected: 0,
  activeDriversSeen: new Set(),
  lastUpdatedAt: new Date().toISOString(),
};

async function flushBreadcrumbs() {
  if (breadcrumbBuffer.size === 0) return;
  const entries = Array.from(breadcrumbBuffer.entries());
  breadcrumbBuffer.clear();

  const docs = entries
    .filter(([, entry]) => entry.points.length > 0)
    .map(([orderId, entry]) => ({
      orderId,
      driverId: entry.driverId,
      batchStart: new Date(entry.points[0].ts),
      batchEnd: new Date(entry.points[entry.points.length - 1].ts),
      points: entry.points,
    }));

  if (docs.length > 0) {
    try {
      await TripBreadcrumb.insertMany(docs, { ordered: false });
      metrics.inc('breadcrumb_batches_flushed_total', docs.length);
    } catch (err) {
      logger.error({ err }, 'Failed to flush breadcrumb batch to MongoDB');
    }
  }
}

const flushTimer = setInterval(flushBreadcrumbs, config.timings.breadcrumbFlushIntervalMs);
flushTimer.unref();

async function handleGpsPing(ping) {
  const { driverId, lat, lng, timestamp, vehicleType, activeOrderId } = ping;
  const metaKey = REDIS_KEYS.driverMeta(driverId);
  const prevMeta = await redis.hgetall(metaKey);
  const prevTs = prevMeta?.ts ? Number(prevMeta.ts) : 0;

  // Timestamp guard: drop out-of-order stale GPS packets
  if (prevTs && timestamp < prevTs) {
    metrics.inc('gps_stale_dropped_total', 1);
    return;
  }

  // Offload fake-GPS anomaly & road snapping to worker_threads
  const analysis = await workerPool.run('ANALYZE_GPS', {
    prev: prevMeta?.lat
      ? { lat: Number(prevMeta.lat), lng: Number(prevMeta.lng), ts: prevTs }
      : null,
    current: ping,
  });

  if (analysis.isAnomaly) {
    metrics.inc('fake_gps_anomalies_total', 1);
    opsAnalytics.anomaliesDetected += 1;
    const alert = {
      id: `anom-${Date.now()}-${driverId}`,
      driverId,
      speedKmh: analysis.speedKmh,
      distanceKm: analysis.distanceKm,
      lat,
      lng,
      reason: analysis.reason,
      detectedAt: new Date().toISOString(),
    };
    recentAnomalies.unshift(alert);
    if (recentAnomalies.length > 50) recentAnomalies.pop();

    await redis.publish(
      REDIS_KEYS.WS_BROADCAST_CHANNEL,
      JSON.stringify({ room: 'ops:live', event: 'fraud:alert', payload: alert })
    );
    // Reject spoofed coordinates from corrupting spatial index
    return;
  }

  const h3Cell = getH3Cell(analysis.snappedLat, analysis.snappedLng);
  const prevCell = prevMeta?.h3Cell;

  // Hot Path Redis update: GEO + H3 Cell Set + 60s Heartbeat TTL
  const pipeline = redis.multi();
  pipeline.geoadd(REDIS_KEYS.DRIVERS_GEO, analysis.snappedLng, analysis.snappedLat, driverId);
  pipeline.set(REDIS_KEYS.driverHeartbeat(driverId), '1', 'EX', config.timings.driverHeartbeatTtlSec);
  pipeline.hset(metaKey, {
    lat: String(analysis.snappedLat),
    lng: String(analysis.snappedLng),
    h3Cell,
    ts: String(timestamp),
    speedKmh: String(analysis.speedKmh),
    vehicleType: vehicleType || 'SEDAN',
    activeOrderId: activeOrderId || '',
  });
  pipeline.expire(metaKey, 120);
  if (prevCell && prevCell !== h3Cell) {
    pipeline.srem(REDIS_KEYS.h3CellDrivers(prevCell), driverId);
  }
  pipeline.sadd(REDIS_KEYS.h3CellDrivers(h3Cell), driverId);
  pipeline.expire(REDIS_KEYS.h3CellDrivers(h3Cell), 120);
  await pipeline.exec();

  // Recompute H3 surge for this cell in worker_threads
  const supply = await redis.scard(REDIS_KEYS.h3CellDrivers(h3Cell));
  const surgeKey = REDIS_KEYS.h3Surge(h3Cell);
  const currentDemand = Number((await redis.hget(surgeKey, 'demand')) || 0);
  const surge = await workerPool.run('COMPUTE_SURGE', { demand: currentDemand, supply });
  await redis.hset(surgeKey, {
    h3Cell,
    demand: String(currentDemand),
    supply: String(supply),
    multiplier: String(surge.multiplier),
    tier: surge.tier,
    updatedAt: String(Date.now()),
  });
  await redis.expire(surgeKey, 300);

  // Broadcast to active customer room & ops live room via Redis Pub/Sub
  const locationPayload = {
    driverId,
    lat: analysis.snappedLat,
    lng: analysis.snappedLng,
    heading: Number(ping.heading || 0),
    speedKmh: analysis.speedKmh,
    h3Cell,
    vehicleType: vehicleType || 'SEDAN',
    activeOrderId: activeOrderId || null,
    timestamp,
  };

  if (activeOrderId) {
    await redis.publish(
      REDIS_KEYS.WS_BROADCAST_CHANNEL,
      JSON.stringify({
        room: `order:${activeOrderId}`,
        event: 'driver:location:update',
        payload: locationPayload,
      })
    );

    // Cold Path: buffer for 30s MongoDB batch insert
    if (!breadcrumbBuffer.has(activeOrderId)) {
      breadcrumbBuffer.set(activeOrderId, { driverId, points: [] });
    }
    breadcrumbBuffer.get(activeOrderId).points.push({
      lat: analysis.snappedLat,
      lng: analysis.snappedLng,
      speedKmh: analysis.speedKmh,
      ts: timestamp,
    });
  }

  await redis.publish(
    REDIS_KEYS.WS_BROADCAST_CHANNEL,
    JSON.stringify({
      room: 'ops:live',
      event: 'driver:location:update',
      payload: locationPayload,
    })
  );

  metrics.inc('gps_pings_indexed_total', 1);
}

// Express REST API
const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(metrics.middleware);

app.get('/health', (_req, res) => res.json({ status: 'ok', service: SERVICE_NAME }));
app.get('/metrics', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; version=0.0.4');
  res.send(metrics.renderPrometheus());
});
app.get('/metrics/json', (_req, res) => res.json(metrics.snapshotJson()));

app.get('/location/drivers/nearby', async (req, res, next) => {
  try {
    const lat = Number(req.query.lat || 25.5941);
    const lng = Number(req.query.lng || 85.1376);
    const radiusKm = Number(req.query.radiusKm || 10);

    const raw = await redis.geosearch(
      REDIS_KEYS.DRIVERS_GEO,
      'FROMLONLAT',
      lng,
      lat,
      'BYRADIUS',
      radiusKm,
      'km',
      'WITHDIST',
      'WITHCOORD',
      'ASC',
      'COUNT',
      50
    );

    const drivers = [];
    for (const [driverId, distKm, [dLng, dLat]] of raw) {
      const alive = await redis.exists(REDIS_KEYS.driverHeartbeat(driverId));
      if (!alive) continue;
      const meta = await redis.hgetall(REDIS_KEYS.driverMeta(driverId));
      drivers.push({
        driverId,
        distanceKm: Number(distKm),
        lat: Number(dLat),
        lng: Number(dLng),
        h3Cell: meta.h3Cell || getH3Cell(dLat, dLng),
        vehicleType: meta.vehicleType || 'SEDAN',
        speedKmh: Number(meta.speedKmh || 0),
        activeOrderId: meta.activeOrderId || null,
      });
    }

    res.json({ center: { lat, lng }, radiusKm, count: drivers.length, drivers });
  } catch (err) {
    next(err);
  }
});

app.get('/location/surge', async (_req, res, next) => {
  try {
    const keys = await redis.keys('h3:surge:*');
    const cells = [];
    for (const key of keys) {
      const data = await redis.hgetall(key);
      if (!data?.h3Cell) continue;
      cells.push({
        h3Cell: data.h3Cell,
        demand: Number(data.demand || 0),
        supply: Number(data.supply || 0),
        multiplier: Number(data.multiplier || 1),
        tier: data.tier || 'NORMAL',
        center: getH3Center(data.h3Cell),
        polygon: getH3Polygon(data.h3Cell),
      });
    }
    res.json({ count: cells.length, cells });
  } catch (err) {
    next(err);
  }
});

app.get('/location/anomalies', (_req, res) => {
  res.json({ count: recentAnomalies.length, anomalies: recentAnomalies });
});

app.get('/location/analytics', (_req, res) => {
  res.json({
    gpsPingsProcessed: opsAnalytics.gpsPingsProcessed,
    orderEventsProcessed: opsAnalytics.orderEventsProcessed,
    anomaliesDetected: opsAnalytics.anomaliesDetected,
    activeDriversCount: opsAnalytics.activeDriversSeen.size,
    lastUpdatedAt: opsAnalytics.lastUpdatedAt,
  });
});

app.use(createErrorHandler(logger));

async function bootstrap() {
  await connectMongo(logger);
  await ensureKafkaTopics(kafka, logger);
  await dltProducer.connect();

  // Consumer Group 1: Location Hot-Path + Breadcrumb Cold-Path
  await hotpathConsumer.connect();
  await hotpathConsumer.subscribe({ topic: KAFKA_TOPICS.RIDER_GPS_PINGS, fromBeginning: false });
  await hotpathConsumer.run({
    eachMessage: async ({ topic, message }) => {
      const raw = message.value?.toString() || '';
      try {
        const ping = JSON.parse(raw);
        await handleGpsPing(ping);
      } catch (err) {
        logger.error({ err }, 'Poison-pill GPS message routed to DLT');
        await sendToKafkaDLT(dltProducer, {
          originalTopic: topic,
          originalKey: message.key?.toString(),
          payload: raw,
          error: err,
          service: SERVICE_NAME,
        });
      }
    },
  });

  // Consumer Group 2: Fraud & Surge Analyzer (tracks order demand per H3 cell)
  await fraudSurgeConsumer.connect();
  await fraudSurgeConsumer.subscribe({ topic: KAFKA_TOPICS.ORDER_EVENTS, fromBeginning: false });
  await fraudSurgeConsumer.run({
    eachMessage: async ({ message }) => {
      try {
        const event = JSON.parse(message.value?.toString() || '{}');
        if (event.eventType === 'ORDER_PLACED' && event.payload?.h3PickupCell) {
          const cell = event.payload.h3PickupCell;
          const surgeKey = REDIS_KEYS.h3Surge(cell);
          const demand = await redis.hincrby(surgeKey, 'demand', 1);
          const supply = await redis.scard(REDIS_KEYS.h3CellDrivers(cell));
          const surge = await workerPool.run('COMPUTE_SURGE', { demand, supply });
          await redis.hset(surgeKey, {
            h3Cell: cell,
            demand: String(demand),
            supply: String(supply),
            multiplier: String(surge.multiplier),
            tier: surge.tier,
            updatedAt: String(Date.now()),
          });
          await redis.expire(surgeKey, 300);
          await redis.publish(
            REDIS_KEYS.WS_BROADCAST_CHANNEL,
            JSON.stringify({
              room: 'ops:live',
              event: 'surge:update',
              payload: { h3Cell: cell, demand, supply, ...surge },
            })
          );
        }
      } catch (err) {
        logger.warn({ err: err.message }, 'Fraud/Surge consumer warning');
      }
    },
  });

  // Consumer Group 3: Live Ops Analytics
  await opsAnalyticsConsumer.connect();
  await opsAnalyticsConsumer.subscribe({ topic: KAFKA_TOPICS.RIDER_GPS_PINGS, fromBeginning: false });
  await opsAnalyticsConsumer.subscribe({ topic: KAFKA_TOPICS.ORDER_EVENTS, fromBeginning: false });
  await opsAnalyticsConsumer.run({
    eachMessage: async ({ topic, message }) => {
      try {
        const data = JSON.parse(message.value?.toString() || '{}');
        if (topic === KAFKA_TOPICS.RIDER_GPS_PINGS) {
          opsAnalytics.gpsPingsProcessed += 1;
          if (data.driverId) opsAnalytics.activeDriversSeen.add(data.driverId);
        } else if (topic === KAFKA_TOPICS.ORDER_EVENTS) {
          opsAnalytics.orderEventsProcessed += 1;
        }
        opsAnalytics.lastUpdatedAt = new Date().toISOString();
      } catch (_err) {
        // Ignore malformed analytics event
      }
    },
  });

  app.listen(PORT, () => {
    logger.info({ port: PORT }, 'Location Service listening');
  });
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Failed to start Location Service');
  process.exit(1);
});

registerGracefulShutdown(logger, async () => {
  clearInterval(flushTimer);
  await flushBreadcrumbs();
  await hotpathConsumer.disconnect();
  await fraudSurgeConsumer.disconnect();
  await opsAnalyticsConsumer.disconnect();
  await dltProducer.disconnect();
  await workerPool.destroy();
  await redis.quit();
  await disconnectMongo();
});
