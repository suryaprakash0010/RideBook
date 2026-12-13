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
  acquireDistributedLock,
  releaseDistributedLock,
  connectRabbitMQ,
  RMQ,
} from '@ridebook/shared';
import { DispatchEngine } from './dispatchEngine.js';

const SERVICE_NAME = 'dispatch-service';
const PORT = Number(process.env.PORT || config.ports.dispatch);
const logger = createLogger(SERVICE_NAME);
const metrics = createMetricsRegistry(SERVICE_NAME);

const redis = createRedisClient(SERVICE_NAME, logger);
let rmqConn;
let rmqChannel;
let engine;

const matchSchema = z.object({
  orderId: z.string().min(1),
  pickup: z.object({ lat: z.number(), lng: z.number(), address: z.string().optional() }),
  dropoff: z.object({ lat: z.number(), lng: z.number(), address: z.string().optional() }),
  fareAmount: z.number().nonnegative().default(120),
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

app.post('/dispatch/match', async (req, res, next) => {
  try {
    const payload = matchSchema.parse(req.body);
    const result = await engine.dispatchOrder(payload);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/dispatch/offers/:orderId/accept', async (req, res, next) => {
  try {
    const driverId = req.body?.driverId || req.headers['x-user-id'];
    if (!driverId) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'driverId is required' });
    }
    const result = await engine.acceptOffer(req.params.orderId, String(driverId));
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

app.post('/dispatch/offers/:orderId/decline', async (req, res, next) => {
  try {
    const driverId = req.body?.driverId || req.headers['x-user-id'];
    if (!driverId) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'driverId is required' });
    }
    const result = await engine.declineOrTimeoutOffer(req.params.orderId, String(driverId), 'DECLINED');
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

/**
 * Lock contention verification endpoint used by smoke-test.js
 * Acquires a driver lock for ttlSec and returns 200 if won or 409 if contended.
 */
app.post('/dispatch/lock-test', async (req, res, next) => {
  try {
    const driverId = String(req.body?.driverId || 'lock-test-driver');
    const ttlSec = Number(req.body?.ttlSec || 5);
    const key = REDIS_KEYS.driverLock(driverId);
    const token = await acquireDistributedLock(redis, key, ttlSec);
    if (!token) {
      return res.status(409).json({ acquired: false, driverId, message: 'Driver already locked' });
    }
    if (req.body?.releaseImmediately) {
      await releaseDistributedLock(redis, key, token);
    }
    return res.status(200).json({ acquired: true, driverId, token });
  } catch (err) {
    return next(err);
  }
});

app.use(createErrorHandler(logger));

async function bootstrap() {
  const rmq = await connectRabbitMQ(logger);
  rmqConn = rmq.connection;
  rmqChannel = rmq.channel;
  engine = new DispatchEngine({ redis, rmqChannel, logger, metrics });

  // Consume expired 15s offers from RabbitMQ Delay Queue -> DLX loop
  await rmqChannel.consume(RMQ.QUEUES.DISPATCH_OFFER_EXPIRED, async (msg) => {
    if (!msg) return;
    try {
      const data = JSON.parse(msg.content.toString());
      await engine.declineOrTimeoutOffer(data.orderId, data.driverId, 'TIMEOUT');
      rmqChannel.ack(msg);
    } catch (err) {
      logger.error({ err }, 'Error processing expired offer message');
      rmqChannel.nack(msg, false, false);
    }
  });

  app.listen(PORT, () => {
    logger.info({ port: PORT }, 'Dispatch Service listening');
  });
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Failed to start Dispatch Service');
  process.exit(1);
});

registerGracefulShutdown(logger, async () => {
  if (rmqChannel) await rmqChannel.close();
  if (rmqConn) await rmqConn.close();
  await redis.quit();
});
