import amqplib from 'amqplib';
import { config } from './config.js';

export const RMQ = Object.freeze({
  EXCHANGES: {
    DIRECT: 'ridebook.direct',
    TOPIC: 'ridebook.topic',
    FANOUT: 'ridebook.fanout',
    DELAY: 'ridebook.delay.exchange',
    DLX: 'ridebook.dlx',
  },
  QUEUES: {
    NOTIFICATIONS_PRIORITY: 'notifications.priority.q',
    PARCEL_WEBHOOKS: 'parcel.webhooks.q',
    INVOICES_PDF: 'invoices.pdf.q',
    OPS_AUDIT: 'ops.audit.q',
    DELAY_OFFER_15S: 'delay.offer.15s.q',
    DELAY_UNPAID_10M: 'delay.unpaid.10m.q',
    DISPATCH_OFFER_EXPIRED: 'dispatch.offer.expired.q',
    ORDER_UNPAID_EXPIRED: 'order.unpaid.expired.q',
    DLQ: 'ridebook.dlq',
  },
  ROUTING_KEYS: {
    NOTIFY_OTP: 'notify.otp',
    NOTIFY_SOS: 'notify.sos',
    NOTIFY_ORDER: 'notify.order',
    NOTIFY_PROMO: 'notify.promo',
    PARCEL_SCAN: 'parcel.scan.event',
    INVOICE_GENERATE: 'invoice.generate',
    DELAY_OFFER: 'delay.offer',
    DELAY_UNPAID: 'delay.unpaid',
    DISPATCH_OFFER_EXPIRED: 'dispatch.offer.expired',
    ORDER_UNPAID_EXPIRED: 'order.unpaid.expired',
  },
});

export async function connectRabbitMQ(logger = null) {
  let attempt = 0;
  while (attempt < 15) {
    try {
      const connection = await amqplib.connect(config.rabbitmq.url);
      const channel = await connection.createChannel();
      await channel.prefetch(10);
      await setupRabbitTopology(channel);
      if (logger) logger.info('RabbitMQ connected and topology asserted');
      return { connection, channel };
    } catch (err) {
      attempt += 1;
      if (logger) logger.warn({ attempt, err: err.message }, 'Waiting for RabbitMQ...');
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw new Error('Failed to connect to RabbitMQ after 15 attempts');
}

export async function setupRabbitTopology(channel) {
  const { EXCHANGES, QUEUES, ROUTING_KEYS } = RMQ;

  // 1. Exchanges (Direct, Topic, Fanout, Delay, DLX)
  await channel.assertExchange(EXCHANGES.DIRECT, 'direct', { durable: true });
  await channel.assertExchange(EXCHANGES.TOPIC, 'topic', { durable: true });
  await channel.assertExchange(EXCHANGES.FANOUT, 'fanout', { durable: true });
  await channel.assertExchange(EXCHANGES.DELAY, 'direct', { durable: true });
  await channel.assertExchange(EXCHANGES.DLX, 'topic', { durable: true });

  // 2. Dead Letter Queue (DLQ)
  await channel.assertQueue(QUEUES.DLQ, { durable: true });
  await channel.bindQueue(QUEUES.DLQ, EXCHANGES.DLX, '#');

  // 3. Priority Queue (x-max-priority: 10) for OTP/SOS before promos
  await channel.assertQueue(QUEUES.NOTIFICATIONS_PRIORITY, {
    durable: true,
    arguments: {
      'x-max-priority': 10,
      'x-dead-letter-exchange': EXCHANGES.DLX,
      'x-dead-letter-routing-key': 'dlq.notifications',
    },
  });
  await channel.bindQueue(QUEUES.NOTIFICATIONS_PRIORITY, EXCHANGES.DIRECT, ROUTING_KEYS.NOTIFY_OTP);
  await channel.bindQueue(QUEUES.NOTIFICATIONS_PRIORITY, EXCHANGES.DIRECT, ROUTING_KEYS.NOTIFY_SOS);
  await channel.bindQueue(QUEUES.NOTIFICATIONS_PRIORITY, EXCHANGES.DIRECT, ROUTING_KEYS.NOTIFY_ORDER);
  await channel.bindQueue(QUEUES.NOTIFICATIONS_PRIORITY, EXCHANGES.DIRECT, ROUTING_KEYS.NOTIFY_PROMO);

  // 4. Topic Queues (Parcel Webhooks & PDF Invoices)
  await channel.assertQueue(QUEUES.PARCEL_WEBHOOKS, {
    durable: true,
    arguments: {
      'x-dead-letter-exchange': EXCHANGES.DLX,
      'x-dead-letter-routing-key': 'dlq.parcel',
    },
  });
  await channel.bindQueue(QUEUES.PARCEL_WEBHOOKS, EXCHANGES.TOPIC, 'parcel.scan.#');

  await channel.assertQueue(QUEUES.INVOICES_PDF, {
    durable: true,
    arguments: {
      'x-dead-letter-exchange': EXCHANGES.DLX,
      'x-dead-letter-routing-key': 'dlq.invoice',
    },
  });
  await channel.bindQueue(QUEUES.INVOICES_PDF, EXCHANGES.TOPIC, ROUTING_KEYS.INVOICE_GENERATE);

  // 5. Fanout Queue (Ops Audit broadcast)
  await channel.assertQueue(QUEUES.OPS_AUDIT, { durable: true });
  await channel.bindQueue(QUEUES.OPS_AUDIT, EXCHANGES.FANOUT, '');

  // 6. Delay Queue Pattern (TTL + DLX loop topology)
  // 15s driver offer timeout
  await channel.assertQueue(QUEUES.DISPATCH_OFFER_EXPIRED, {
    durable: true,
    arguments: {
      'x-dead-letter-exchange': EXCHANGES.DLX,
      'x-dead-letter-routing-key': 'dlq.dispatch.timeout',
    },
  });
  await channel.bindQueue(
    QUEUES.DISPATCH_OFFER_EXPIRED,
    EXCHANGES.DIRECT,
    ROUTING_KEYS.DISPATCH_OFFER_EXPIRED
  );

  await channel.assertQueue(QUEUES.DELAY_OFFER_15S, {
    durable: true,
    arguments: {
      'x-message-ttl': config.timings.offerTimeoutMs,
      'x-dead-letter-exchange': EXCHANGES.DIRECT,
      'x-dead-letter-routing-key': ROUTING_KEYS.DISPATCH_OFFER_EXPIRED,
    },
  });
  await channel.bindQueue(QUEUES.DELAY_OFFER_15S, EXCHANGES.DELAY, ROUTING_KEYS.DELAY_OFFER);

  // 10m unpaid order auto-cancellation
  await channel.assertQueue(QUEUES.ORDER_UNPAID_EXPIRED, {
    durable: true,
    arguments: {
      'x-dead-letter-exchange': EXCHANGES.DLX,
      'x-dead-letter-routing-key': 'dlq.order.unpaid',
    },
  });
  await channel.bindQueue(
    QUEUES.ORDER_UNPAID_EXPIRED,
    EXCHANGES.DIRECT,
    ROUTING_KEYS.ORDER_UNPAID_EXPIRED
  );

  await channel.assertQueue(QUEUES.DELAY_UNPAID_10M, {
    durable: true,
    arguments: {
      'x-message-ttl': config.timings.unpaidCancelTimeoutMs,
      'x-dead-letter-exchange': EXCHANGES.DIRECT,
      'x-dead-letter-routing-key': ROUTING_KEYS.ORDER_UNPAID_EXPIRED,
    },
  });
  await channel.bindQueue(QUEUES.DELAY_UNPAID_10M, EXCHANGES.DELAY, ROUTING_KEYS.DELAY_UNPAID);
}

export function publishPersistent(channel, exchange, routingKey, payload, options = {}) {
  const buffer = Buffer.from(JSON.stringify(payload));
  return channel.publish(exchange, routingKey, buffer, {
    persistent: true,
    deliveryMode: 2,
    contentType: 'application/json',
    timestamp: Date.now(),
    ...options,
  });
}

export function getDeathCount(msg) {
  const xDeath = msg?.properties?.headers?.['x-death'];
  if (!Array.isArray(xDeath)) return 0;
  return xDeath.reduce((sum, entry) => sum + Number(entry.count || 0), 0);
}
