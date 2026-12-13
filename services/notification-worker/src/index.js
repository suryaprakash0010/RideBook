import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { Worker } from 'worker_threads';
import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import {
  config,
  createLogger,
  createMetricsRegistry,
  createErrorHandler,
  registerGracefulShutdown,
  connectRabbitMQ,
  RMQ,
  publishPersistent,
  getDeathCount,
  NotFoundError,
} from '@ridebook/shared';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INVOICE_DIR = path.resolve(__dirname, '../../invoices');
const SERVICE_NAME = 'notification-worker';
const PORT = Number(process.env.PORT || config.ports.notification);
const logger = createLogger(SERVICE_NAME);
const metrics = createMetricsRegistry(SERVICE_NAME);

let rmqConn;
let rmqChannel;

const processedNotifications = [];
const dlqStore = new Map();

// Dedicated worker_thread for CPU-bound PDF generation
const pdfWorker = new Worker(path.resolve(__dirname, 'workers/pdfWorker.js'));
let pdfTaskSeq = 1;
const pdfPending = new Map();
pdfWorker.on('message', ({ taskId, ok, result, error }) => {
  const entry = pdfPending.get(taskId);
  if (!entry) return;
  pdfPending.delete(taskId);
  if (ok) entry.resolve(result);
  else entry.reject(new Error(error));
});

function generateInvoiceOffThread(order) {
  return new Promise((resolve, reject) => {
    const taskId = pdfTaskSeq++;
    pdfPending.set(taskId, { resolve, reject });
    pdfWorker.postMessage({ taskId, invoiceDir: INVOICE_DIR, order });
  });
}

const sendNotificationSchema = z.object({
  userId: z.string().default('demo-user'),
  channel: z.enum(['SMS', 'PUSH', 'EMAIL', 'SOS']).default('PUSH'),
  priority: z.number().int().min(1).max(10).default(5),
  title: z.string().min(1),
  message: z.string().min(1),
  forceFail: z.boolean().optional().default(false),
});

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(metrics.middleware);

app.get('/health', (_req, res) =>
  res.json({
    status: 'ok',
    service: SERVICE_NAME,
    dlqCount: dlqStore.size,
  })
);
app.get('/metrics', (_req, res) => {
  metrics.setGauge('rabbitmq_dlq_messages', dlqStore.size);
  res.setHeader('Content-Type', 'text/plain; version=0.0.4');
  res.send(metrics.renderPrometheus());
});
app.get('/metrics/json', (_req, res) => {
  metrics.setGauge('rabbitmq_dlq_messages', dlqStore.size);
  res.json(metrics.snapshotJson());
});

// Enqueue prioritized notification (10 = SOS/OTP, 1 = Promo)
app.post('/notifications/send', (req, res, next) => {
  try {
    const data = sendNotificationSchema.parse(req.body);
    const routingKey =
      data.priority >= 9
        ? RMQ.ROUTING_KEYS.NOTIFY_SOS
        : data.priority >= 7
          ? RMQ.ROUTING_KEYS.NOTIFY_OTP
          : data.priority >= 4
            ? RMQ.ROUTING_KEYS.NOTIFY_ORDER
            : RMQ.ROUTING_KEYS.NOTIFY_PROMO;

    publishPersistent(rmqChannel, RMQ.EXCHANGES.DIRECT, routingKey, data, {
      priority: data.priority,
    });
    res.status(202).json({ queued: true, routingKey, priority: data.priority });
  } catch (err) {
    next(err);
  }
});

app.get('/notifications/recent', (_req, res) => {
  res.json({ count: processedNotifications.length, items: processedNotifications });
});

// Inject a test poison-pill message into notifications.priority.q so it routes to DLQ
app.post('/notifications/dlq/simulate', (req, res) => {
  const payload = {
    userId: req.body?.userId || 'smoke-test-user',
    channel: 'SMS',
    priority: 8,
    title: req.body?.title || 'Simulated Poison Pill',
    message: req.body?.message || 'Intentional failure to verify RabbitMQ DLQ & Replay',
    forceFail: true,
    simulatedAt: new Date().toISOString(),
  };

  publishPersistent(rmqChannel, RMQ.EXCHANGES.DIRECT, RMQ.ROUTING_KEYS.NOTIFY_OTP, payload, {
    priority: 8,
  });

  res.status(202).json({
    queued: true,
    message: 'Poison-pill notification published; it will fail and land in DLQ',
  });
});

// Admin DLQ Viewer
app.get('/notifications/dlq', (_req, res) => {
  const items = Array.from(dlqStore.values()).sort(
    (a, b) => new Date(b.deadLetteredAt).getTime() - new Date(a.deadLetteredAt).getTime()
  );
  res.json({ count: items.length, items });
});

// Admin DLQ Replay API
app.post('/notifications/dlq/:id/replay', (req, res, next) => {
  try {
    const item = dlqStore.get(req.params.id);
    if (!item) throw new NotFoundError(`DLQ message ${req.params.id} not found`);

    const replayPayload = { ...item.payload, forceFail: false, replayedAt: new Date().toISOString() };
    const targetExchange = item.originalExchange || RMQ.EXCHANGES.DIRECT;
    const targetRoutingKey = item.originalRoutingKey || RMQ.ROUTING_KEYS.NOTIFY_ORDER;

    publishPersistent(rmqChannel, targetExchange, targetRoutingKey, replayPayload, {
      priority: replayPayload.priority || 5,
    });
    dlqStore.delete(req.params.id);
    metrics.inc('dlq_messages_replayed_total', 1);

    res.json({
      replayed: true,
      id: req.params.id,
      targetExchange,
      targetRoutingKey,
    });
  } catch (err) {
    next(err);
  }
});

// Serve Generated PDF Invoice
app.get('/notifications/invoices/:orderId', (req, res, next) => {
  const filePath = path.join(INVOICE_DIR, `invoice-${req.params.orderId}.pdf`);
  if (!fs.existsSync(filePath)) {
    return next(new NotFoundError(`Invoice PDF for order ${req.params.orderId} not found`));
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="invoice-${req.params.orderId}.pdf"`);
  return fs.createReadStream(filePath).pipe(res);
});

app.use(createErrorHandler(logger));

async function bootstrap() {
  const rmq = await connectRabbitMQ(logger);
  rmqConn = rmq.connection;
  rmqChannel = rmq.channel;

  // 1. Priority Queue Consumer (OTP/SOS before Promos)
  await rmqChannel.consume(RMQ.QUEUES.NOTIFICATIONS_PRIORITY, async (msg) => {
    if (!msg) return;
    try {
      const payload = JSON.parse(msg.content.toString());
      if (payload.forceFail) {
        throw new Error('Simulated provider failure (forceFail=true)');
      }

      const record = {
        id: crypto.randomUUID(),
        ...payload,
        priority: msg.properties.priority || payload.priority || 5,
        routingKey: msg.fields.routingKey,
        processedAt: new Date().toISOString(),
      };
      processedNotifications.unshift(record);
      if (processedNotifications.length > 50) processedNotifications.pop();

      metrics.inc('notifications_sent_total', 1);
      logger.info(
        { channel: record.channel, priority: record.priority, title: record.title },
        'Mock notification delivered'
      );
      rmqChannel.ack(msg);
    } catch (err) {
      logger.warn({ err: err.message }, 'Notification failed; nacking to DLX -> DLQ');
      metrics.inc('notifications_failed_total', 1);
      rmqChannel.nack(msg, false, false);
    }
  });

  // 2. PDF Invoice Topic Queue Consumer (worker_threads pdfkit)
  await rmqChannel.consume(RMQ.QUEUES.INVOICES_PDF, async (msg) => {
    if (!msg) return;
    try {
      const order = JSON.parse(msg.content.toString());
      const res = await generateInvoiceOffThread(order);
      metrics.inc('pdf_invoices_generated_total', 1);
      logger.info({ orderId: order.orderId, file: res.filename }, 'PDF invoice generated in worker_thread');
      rmqChannel.ack(msg);
    } catch (err) {
      logger.error({ err }, 'PDF invoice generation failed');
      rmqChannel.nack(msg, false, false);
    }
  });

  // 3. Dead Letter Queue Consumer (stores dead-lettered messages with x-death metadata for Admin Replay)
  await rmqChannel.consume(RMQ.QUEUES.DLQ, async (msg) => {
    if (!msg) return;
    try {
      const id = crypto.randomUUID();
      const raw = msg.content.toString();
      let payload;
      try {
        payload = JSON.parse(raw);
      } catch (_e) {
        payload = { raw };
      }

      const xDeath = msg.properties.headers?.['x-death'];
      const firstDeath = Array.isArray(xDeath) ? xDeath[0] : null;

      dlqStore.set(id, {
        id,
        dlqRoutingKey: msg.fields.routingKey,
        originalExchange: firstDeath?.exchange || RMQ.EXCHANGES.DIRECT,
        originalRoutingKey: firstDeath?.['routing-keys']?.[0] || RMQ.ROUTING_KEYS.NOTIFY_ORDER,
        originalQueue: firstDeath?.queue || 'unknown',
        deathCount: getDeathCount(msg),
        reason: firstDeath?.reason || 'rejected',
        payload,
        deadLetteredAt: new Date().toISOString(),
      });

      metrics.inc('dlq_messages_captured_total', 1);
      rmqChannel.ack(msg);
    } catch (err) {
      logger.error({ err }, 'Error capturing DLQ message');
      rmqChannel.ack(msg);
    }
  });

  app.listen(PORT, () => {
    logger.info({ port: PORT }, 'Notification Worker listening');
  });
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Failed to start Notification Worker');
  process.exit(1);
});

registerGracefulShutdown(logger, async () => {
  await pdfWorker.terminate();
  if (rmqChannel) await rmqChannel.close();
  if (rmqConn) await rmqConn.close();
});
