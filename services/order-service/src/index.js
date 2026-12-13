import express from 'express';
import cors from 'cors';
import {
  config,
  createLogger,
  createMetricsRegistry,
  createErrorHandler,
  registerGracefulShutdown,
  createPgPool,
  createRedisClient,
  createKafkaClient,
  ensureKafkaTopics,
  connectRabbitMQ,
  RMQ,
} from '@ridebook/shared';
import { OrderRepository } from './repositories/orderRepository.js';
import { OrderService } from './services/orderService.js';
import { createOrderController } from './controllers/orderController.js';
import { OutboxRelayWorker } from './workers/outboxRelay.js';

const SERVICE_NAME = 'order-service';
const PORT = Number(process.env.PORT || config.ports.order);
const logger = createLogger(SERVICE_NAME);
const metrics = createMetricsRegistry(SERVICE_NAME);

const pgPool = createPgPool(logger);
const redis = createRedisClient(SERVICE_NAME, logger);
const kafka = createKafkaClient(SERVICE_NAME);
const kafkaProducer = kafka.producer({ allowAutoTopicCreation: true });

let rmqConn;
let rmqChannel;
let outboxRelay;

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(metrics.middleware);

app.get('/health', async (_req, res) => {
  try {
    await pgPool.query('SELECT 1');
    res.json({ status: 'ok', service: SERVICE_NAME, db: 'connected' });
  } catch (err) {
    res.status(503).json({ status: 'degraded', service: SERVICE_NAME, error: err.message });
  }
});

app.get('/metrics', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; version=0.0.4');
  res.send(metrics.renderPrometheus());
});
app.get('/metrics/json', (_req, res) => res.json(metrics.snapshotJson()));

async function bootstrap() {
  await ensureKafkaTopics(kafka, logger);
  await kafkaProducer.connect();

  const rmq = await connectRabbitMQ(logger);
  rmqConn = rmq.connection;
  rmqChannel = rmq.channel;

  const orderRepo = new OrderRepository(pgPool);
  const orderService = new OrderService({ orderRepo, redis, rmqChannel, logger, metrics });

  app.use('/orders', createOrderController(orderService));
  app.use(createErrorHandler(logger));

  // Start Transactional Outbox Relay Worker
  outboxRelay = new OutboxRelayWorker({ pgPool, kafkaProducer, logger, metrics });
  outboxRelay.start();

  // Consume 10-minute unpaid order auto-cancellation messages from RabbitMQ Delay Queue
  await rmqChannel.consume(RMQ.QUEUES.ORDER_UNPAID_EXPIRED, async (msg) => {
    if (!msg) return;
    try {
      const data = JSON.parse(msg.content.toString());
      await orderService.handleUnpaidTimeout(data.orderId);
      rmqChannel.ack(msg);
    } catch (err) {
      logger.error({ err }, 'Failed handling unpaid order expiration');
      rmqChannel.nack(msg, false, false);
    }
  });

  app.listen(PORT, () => {
    logger.info({ port: PORT }, 'Order Service listening');
  });
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Failed to start Order Service');
  process.exit(1);
});

registerGracefulShutdown(logger, async () => {
  if (outboxRelay) outboxRelay.stop();
  if (rmqChannel) await rmqChannel.close();
  if (rmqConn) await rmqConn.close();
  await kafkaProducer.disconnect();
  await redis.quit();
  await pgPool.end();
});
