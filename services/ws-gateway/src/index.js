import http from 'http';
import express from 'express';
import cors from 'cors';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import {
  config,
  createLogger,
  createMetricsRegistry,
  registerGracefulShutdown,
  createRedisClient,
  REDIS_KEYS,
  createKafkaClient,
  ensureKafkaTopics,
  KAFKA_TOPICS,
} from '@ridebook/shared';

const INSTANCE_ID = process.env.INSTANCE_ID || 'ws-gateway-1';
const PORT = Number(process.env.PORT || config.ports.wsGateway1);
const logger = createLogger(INSTANCE_ID);
const metrics = createMetricsRegistry(INSTANCE_ID);

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(metrics.middleware);

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: { origin: true, credentials: true },
  pingInterval: 10000,
  pingTimeout: 20000,
  transports: ['websocket', 'polling'],
});

const pubClient = createRedisClient(`${INSTANCE_ID}-pub`, logger);
const subClient = pubClient.duplicate();
const appRedis = createRedisClient(`${INSTANCE_ID}-app`, logger);
const broadcastSub = createRedisClient(`${INSTANCE_ID}-broadcast`, logger);

const kafka = createKafkaClient(INSTANCE_ID);
const producer = kafka.producer({ allowAutoTopicCreation: true });

async function recordRoomEvent(room, eventName, payload) {
  const key = REDIS_KEYS.wsEvents(room);
  const envelope = JSON.stringify({
    event: eventName,
    payload,
    ts: Date.now(),
    instanceId: INSTANCE_ID,
  });
  await appRedis.lpush(key, envelope);
  await appRedis.ltrim(key, 0, 49);
  await appRedis.expire(key, 600);
}

// Health, Metrics & Missed-Event Sync Endpoints
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: INSTANCE_ID,
    connectedClients: io.engine.clientsCount,
  });
});

app.get('/metrics', (_req, res) => {
  metrics.setGauge('ws_connected_clients', io.engine.clientsCount);
  res.setHeader('Content-Type', 'text/plain; version=0.0.4');
  res.send(metrics.renderPrometheus());
});

app.get('/metrics/json', (_req, res) => {
  metrics.setGauge('ws_connected_clients', io.engine.clientsCount);
  res.json(metrics.snapshotJson());
});

/**
 * Missed-event sync endpoint called by clients after reconnect backoff.
 * GET /ws/sync?room=order:<id>&since=<epochMs>
 */
app.get('/ws/sync', async (req, res, next) => {
  try {
    const room = String(req.query.room || '');
    const since = Number(req.query.since || 0);
    if (!room) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'room query param required' });
    }
    const rawEvents = await appRedis.lrange(REDIS_KEYS.wsEvents(room), 0, 49);
    const events = rawEvents
      .map((item) => JSON.parse(item))
      .filter((e) => e.ts > since)
      .reverse();

    return res.json({ room, instanceId: INSTANCE_ID, count: events.length, events });
  } catch (err) {
    return next(err);
  }
});

async function bootstrap() {
  await ensureKafkaTopics(kafka, logger);
  await producer.connect();

  io.adapter(createAdapter(pubClient, subClient));

  // Subscribe to cross-service Redis Pub/Sub broadcast channel
  await broadcastSub.subscribe(REDIS_KEYS.WS_BROADCAST_CHANNEL);
  broadcastSub.on('message', async (_channel, message) => {
    try {
      const { room, event, payload } = JSON.parse(message);
      if (!event) return;
      if (room) {
        io.to(room).emit(event, { ...payload, _wsInstance: INSTANCE_ID });
        await recordRoomEvent(room, event, payload);
      } else {
        io.emit(event, { ...payload, _wsInstance: INSTANCE_ID });
      }
      metrics.inc('ws_broadcasts_emitted_total', 1);
    } catch (err) {
      logger.error({ err }, 'Failed to process ws:broadcast message');
    }
  });

  io.on('connection', (socket) => {
    metrics.inc('ws_connections_total', 1);
    logger.info({ socketId: socket.id, instance: INSTANCE_ID }, 'Client connected');

    socket.emit('ws:welcome', { instanceId: INSTANCE_ID, serverTime: Date.now() });

    socket.on('driver:register', ({ driverId, vehicleType }) => {
      if (!driverId) return;
      socket.join(`driver:${driverId}`);
      socket.data.driverId = driverId;
      socket.data.vehicleType = vehicleType || 'SEDAN';
      logger.debug({ driverId, socketId: socket.id }, 'Driver joined personal room');
    });

    socket.on('driver:offline', async ({ driverId } = {}) => {
      const targetId = String(driverId || socket.data.driverId || '').trim();
      if (!targetId) return;
      try {
        await appRedis
          .multi()
          .del(REDIS_KEYS.driverHeartbeat(targetId))
          .del(REDIS_KEYS.driverMeta(targetId))
          .zrem(REDIS_KEYS.DRIVERS_GEO, targetId)
          .exec();
        await appRedis.publish(
          REDIS_KEYS.WS_BROADCAST_CHANNEL,
          JSON.stringify({
            room: 'ops:live',
            event: 'driver:offline',
            payload: { driverId: targetId, timestamp: Date.now() },
          })
        );
        logger.debug({ driverId: targetId }, 'Driver marked offline');
      } catch (err) {
        logger.warn({ err: err.message, driverId: targetId }, 'Failed to mark driver offline');
      }
    });

    socket.on('order:subscribe', ({ orderId }) => {
      if (!orderId) return;
      socket.join(`order:${orderId}`);
    });

    socket.on('ops:subscribe', () => {
      socket.join('ops:live');
    });

    // Hot Path: Driver GPS ping -> Kafka rider-gps-pings partitioned by driverId
    socket.on('driver:location', async (ping) => {
      try {
        if (!ping?.driverId || typeof ping.lat !== 'number' || typeof ping.lng !== 'number') {
          return;
        }
        const enriched = {
          driverId: String(ping.driverId),
          lat: Number(ping.lat),
          lng: Number(ping.lng),
          heading: Number(ping.heading || 0),
          vehicleType: ping.vehicleType || socket.data.vehicleType || 'SEDAN',
          activeOrderId: ping.activeOrderId || null,
          timestamp: Number(ping.timestamp || Date.now()),
          simulateSpoof: Boolean(ping.simulateSpoof),
          isSimulator: Boolean(ping.isSimulator),
        };

        await producer.send({
          topic: KAFKA_TOPICS.RIDER_GPS_PINGS,
          messages: [
            {
              key: enriched.driverId,
              value: JSON.stringify(enriched),
            },
          ],
        });
        metrics.inc('gps_pings_published_total', 1);
      } catch (err) {
        logger.error({ err }, 'Failed to publish GPS ping to Kafka');
      }
    });

    socket.on('disconnect', (reason) => {
      logger.debug({ socketId: socket.id, reason }, 'Client disconnected');
    });
  });

  httpServer.listen(PORT, () => {
    logger.info({ port: PORT, instance: INSTANCE_ID }, 'WebSocket Gateway listening');
  });
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Failed to start WebSocket Gateway');
  process.exit(1);
});

registerGracefulShutdown(logger, async () => {
  io.close();
  await new Promise((resolve) => httpServer.close(resolve));
  await producer.disconnect();
  await broadcastSub.quit();
  await appRedis.quit();
  await pubClient.quit();
  await subClient.quit();
});
