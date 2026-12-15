import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import {
  config,
  createLogger,
  createMetricsRegistry,
  createErrorHandler,
  registerGracefulShutdown,
  createRedisClient,
  REDIS_KEYS,
  cacheAside,
  writeThroughCache,
  connectMongo,
  disconnectMongo,
  createKafkaClient,
  ensureKafkaTopics,
  KAFKA_TOPICS,
  sendToKafkaDLT,
  connectRabbitMQ,
  RMQ,
  publishPersistent,
  PARCEL_STATES,
  assertParcelTransition,
  NotFoundError,
} from '@ridebook/shared';
import { OrderTimeline, ParcelLedger, TripBreadcrumbRead } from './models/trackingModels.js';

const SERVICE_NAME = 'tracking-service';
const PORT = Number(process.env.PORT || config.ports.tracking);
const logger = createLogger(SERVICE_NAME);
const metrics = createMetricsRegistry(SERVICE_NAME);

const redis = createRedisClient(SERVICE_NAME, logger);
const kafka = createKafkaClient(SERVICE_NAME);
const cqrsConsumer = kafka.consumer({ groupId: 'tracking-cqrs-cg' });
const dltProducer = kafka.producer({ allowAutoTopicCreation: true });

let rmqConn;
let rmqChannel;

// Active SSE subscribers: Map<orderId, Set<res>>
const sseClients = new Map();

function pushSseUpdate(orderId, payload) {
  const clients = sseClients.get(orderId);
  if (!clients || clients.size === 0) return;
  const data = `event: status\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    res.write(data);
  }
}

function generateAwb() {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `OMNI-${dateStr}-${rand}`;
}

async function projectOrderEvent(envelope) {
  const p = envelope.payload;
  if (!p?.orderId) return;

  const existing = await OrderTimeline.findOne({ orderId: p.orderId });
  if (existing && p.stateVersion <= existing.stateVersion) {
    metrics.inc('cqrs_stale_event_skipped_total', 1);
    return;
  }

  const eventEntry = {
    status: p.status,
    stateVersion: p.stateVersion,
    timestamp: new Date(p.timestamp || Date.now()),
    actorId: p.actorId || null,
    note: p.note || `Order state changed to ${p.status}`,
  };

  let doc;
  if (!existing) {
    doc = await OrderTimeline.create({
      orderId: p.orderId,
      orderType: p.orderType || 'RIDE',
      riderId: p.riderId || null,
      driverId: p.driverId || null,
      currentStatus: p.status,
      stateVersion: p.stateVersion,
      fareAmount: p.fareAmount || 0,
      surgeMultiplier: p.surgeMultiplier || 1,
      awbNumber: p.awbNumber || null,
      pickup: p.pickup || undefined,
      dropoff: p.dropoff || undefined,
      events: [eventEntry],
    });
  } else {
    existing.currentStatus = p.status;
    existing.stateVersion = p.stateVersion;
    if (p.driverId) existing.driverId = p.driverId;
    existing.events.push(eventEntry);
    doc = await existing.save();
  }

  const plain = doc.toObject();
  // Write-Through Cache in Redis with TTL Jitter
  await writeThroughCache(redis, REDIS_KEYS.orderTracking(p.orderId), plain, 120);

  // Push to SSE & WebSocket clients
  pushSseUpdate(p.orderId, plain);
  await redis.publish(
    REDIS_KEYS.WS_BROADCAST_CHANNEL,
    JSON.stringify({
      room: `order:${p.orderId}`,
      event: 'order:status:update',
      payload: {
        orderId: plain.orderId,
        currentStatus: plain.currentStatus,
        stateVersion: plain.stateVersion,
        driverId: plain.driverId,
        events: plain.events,
      },
    })
  );
  await redis.publish(
    REDIS_KEYS.WS_BROADCAST_CHANNEL,
    JSON.stringify({
      room: 'ops:live',
      event: 'order:status:update',
      payload: {
        orderId: plain.orderId,
        currentStatus: plain.currentStatus,
        stateVersion: plain.stateVersion,
        driverId: plain.driverId,
      },
    })
  );

  metrics.inc('cqrs_order_events_projected_total', 1);
}

const createParcelSchema = z.object({
  senderName: z.string().min(2).max(120),
  recipientName: z.string().min(2).max(120),
  weightKg: z.number().positive().default(1.5),
  originHub: z.string().min(2).default('PAT-HUB-01'),
  originHubName: z.string().optional().default('Patna Central Sortation Hub'),
  originLat: z.number().optional().default(25.5941),
  originLng: z.number().optional().default(85.1376),
  destinationHub: z.string().min(2).default('DEL-HUB-04'),
  orderId: z.string().optional().nullable(),
});

const hubScanSchema = z.object({
  status: z.enum(Object.values(PARCEL_STATES)),
  hubCode: z.string().min(2),
  hubName: z.string().min(2),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  operatorId: z.string().optional().default('scanner-op-01'),
  remarks: z.string().optional().default('Hub barcode scanned'),
});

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

// CQRS Order Tracking Read (Redis Write-Through -> MongoDB fallback)
app.get('/tracking/orders/:id', async (req, res, next) => {
  try {
    const orderId = req.params.id;
    const { data, cacheHit } = await cacheAside(
      redis,
      REDIS_KEYS.orderTracking(orderId),
      120,
      async () => {
        const doc = await OrderTimeline.findOne({ orderId }).lean();
        return doc || null;
      }
    );
    if (!data) throw new NotFoundError(`Tracking timeline for order ${orderId} not found`);
    res.setHeader('X-Cache', cacheHit ? 'HIT' : 'MISS');
    res.json({ cacheHit, timeline: data });
  } catch (err) {
    next(err);
  }
});

// Live SSE Stream for Order Tracking
app.get('/tracking/orders/:id/stream', async (req, res) => {
  const orderId = req.params.id;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  if (!sseClients.has(orderId)) sseClients.set(orderId, new Set());
  sseClients.get(orderId).add(res);

  // Send initial snapshot immediately
  const snapshot = await OrderTimeline.findOne({ orderId }).lean();
  if (snapshot) {
    res.write(`event: status\ndata: ${JSON.stringify(snapshot)}\n\n`);
  }

  const heartbeat = setInterval(() => {
    res.write(`: ping ${Date.now()}\n\n`);
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    const set = sseClients.get(orderId);
    if (set) {
      set.delete(res);
      if (set.size === 0) sseClients.delete(orderId);
    }
  });
});

// Trip GPS Breadcrumbs (Cold Path history from MongoDB)
app.get('/tracking/orders/:id/breadcrumbs', async (req, res, next) => {
  try {
    const batches = await TripBreadcrumbRead.find({ orderId: req.params.id })
      .sort({ batchStart: 1 })
      .lean();
    const points = batches.flatMap((b) => b.points || []);
    res.json({ orderId: req.params.id, batchCount: batches.length, pointCount: points.length, points });
  } catch (err) {
    next(err);
  }
});

// Parcel Pipeline: Create Parcel with Unique AWB (OMNI-YYYYMMDD-XXXX)
app.post('/tracking/parcels', async (req, res, next) => {
  try {
    const data = createParcelSchema.parse(req.body);
    const awb = generateAwb();
    const initialScan = {
      status: PARCEL_STATES.BOOKED,
      hubCode: data.originHub,
      hubName: data.originHubName,
      lat: data.originLat,
      lng: data.originLng,
      operatorId: 'booking-api',
      remarks: 'AWB generated and parcel booked',
      scannedAt: new Date(),
    };

    const parcel = await ParcelLedger.create({
      awb,
      orderId: data.orderId || null,
      senderName: data.senderName,
      recipientName: data.recipientName,
      weightKg: data.weightKg,
      originHub: data.originHub,
      destinationHub: data.destinationHub,
      currentStatus: PARCEL_STATES.BOOKED,
      stateVersion: 1,
      scans: [initialScan],
    });

    const plain = parcel.toObject();
    await writeThroughCache(redis, REDIS_KEYS.parcelTracking(awb), plain, 300);
    metrics.inc('parcels_booked_total', 1);
    res.status(201).json({ awb, parcel: plain });
  } catch (err) {
    next(err);
  }
});

// List recent parcels
app.get('/tracking/parcels', async (_req, res, next) => {
  try {
    const parcels = await ParcelLedger.find().sort({ updatedAt: -1 }).limit(30).lean();
    res.json({ count: parcels.length, parcels });
  } catch (err) {
    next(err);
  }
});

// Public Instant AWB Lookup (Redis-first without hitting MongoDB)
app.get('/tracking/parcels/:awb', async (req, res, next) => {
  try {
    const awb = req.params.awb.toUpperCase();
    const { data, cacheHit } = await cacheAside(
      redis,
      REDIS_KEYS.parcelTracking(awb),
      300,
      async () => {
        const doc = await ParcelLedger.findOne({ awb }).lean();
        return doc || null;
      }
    );
    if (!data) throw new NotFoundError(`Parcel with AWB ${awb} not found`);
    res.setHeader('X-Cache', cacheHit ? 'HIT' : 'MISS');
    res.json({ cacheHit, parcel: data });
  } catch (err) {
    next(err);
  }
});

// Hub Barcode Scanner Webhook API -> publishes to RabbitMQ parcel.webhooks.q
app.post('/tracking/parcels/:awb/scan', async (req, res, next) => {
  try {
    const awb = req.params.awb.toUpperCase();
    const scan = hubScanSchema.parse(req.body);
    const parcel = await ParcelLedger.findOne({ awb });
    if (!parcel) throw new NotFoundError(`Parcel ${awb} not found`);

    // Validate Parcel FSM before enqueuing
    assertParcelTransition(parcel.currentStatus, scan.status);

    const payload = {
      awb,
      ...scan,
      scannedAt: new Date().toISOString(),
    };

    publishPersistent(rmqChannel, RMQ.EXCHANGES.TOPIC, RMQ.ROUTING_KEYS.PARCEL_SCAN, payload);
    metrics.inc('parcel_scans_enqueued_total', 1);

    res.status(202).json({
      queued: true,
      awb,
      nextStatus: scan.status,
      message: 'Hub barcode scan accepted into RabbitMQ webhook pipeline',
    });
  } catch (err) {
    next(err);
  }
});

app.use(createErrorHandler(logger));

async function bootstrap() {
  await connectMongo(logger);
  await ensureKafkaTopics(kafka, logger);
  await dltProducer.connect();

  const rmq = await connectRabbitMQ(logger);
  rmqConn = rmq.connection;
  rmqChannel = rmq.channel;

  // Kafka CQRS Projector Consumer (order-events)
  await cqrsConsumer.connect();
  await cqrsConsumer.subscribe({ topic: KAFKA_TOPICS.ORDER_EVENTS, fromBeginning: false });
  await cqrsConsumer.run({
    eachMessage: async ({ topic, message }) => {
      const raw = message.value?.toString() || '';
      try {
        const envelope = JSON.parse(raw);
        await projectOrderEvent(envelope);
      } catch (err) {
        logger.error({ err }, 'Poison-pill order event routed to Kafka DLT');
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

  // RabbitMQ Parcel Hub Scanner Webhook Consumer
  await rmqChannel.consume(RMQ.QUEUES.PARCEL_WEBHOOKS, async (msg) => {
    if (!msg) return;
    try {
      const scan = JSON.parse(msg.content.toString());
      const parcel = await ParcelLedger.findOne({ awb: scan.awb });
      if (!parcel) {
        rmqChannel.ack(msg);
        return;
      }

      // Append-only audit log update
      parcel.currentStatus = scan.status;
      parcel.stateVersion += 1;
      parcel.scans.push({
        status: scan.status,
        hubCode: scan.hubCode,
        hubName: scan.hubName,
        lat: scan.lat,
        lng: scan.lng,
        operatorId: scan.operatorId,
        remarks: scan.remarks,
        scannedAt: new Date(scan.scannedAt || Date.now()),
      });
      await parcel.save();

      const plain = parcel.toObject();
      await writeThroughCache(redis, REDIS_KEYS.parcelTracking(scan.awb), plain, 300);

      await redis.publish(
        REDIS_KEYS.WS_BROADCAST_CHANNEL,
        JSON.stringify({
          room: 'ops:live',
          event: 'parcel:scan:update',
          payload: plain,
        })
      );

      metrics.inc('parcel_scans_processed_total', 1);
      rmqChannel.ack(msg);
    } catch (err) {
      logger.error({ err }, 'Failed to process parcel scan webhook, nacking to DLQ');
      rmqChannel.nack(msg, false, false);
    }
  });

  app.listen(PORT, () => {
    logger.info({ port: PORT }, 'Tracking Service listening');
  });
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Failed to start Tracking Service');
  process.exit(1);
});

registerGracefulShutdown(logger, async () => {
  await cqrsConsumer.disconnect();
  await dltProducer.disconnect();
  if (rmqChannel) await rmqChannel.close();
  if (rmqConn) await rmqConn.close();
  await redis.quit();
  await disconnectMongo();
});
