import { config, withTransaction } from '@ridebook/shared';

/**
 * Transactional Outbox Relay Worker.
 * Polls PostgreSQL `outbox_events` using `FOR UPDATE SKIP LOCKED`,
 * publishes reliably to Kafka `order-events` partitioned by `orderId`,
 * and marks rows as PUBLISHED. Zero dual-write inconsistencies.
 */
export class OutboxRelayWorker {
  constructor({ pgPool, kafkaProducer, logger, metrics }) {
    this.pgPool = pgPool;
    this.kafkaProducer = kafkaProducer;
    this.logger = logger;
    this.metrics = metrics;
    this.running = false;
    this.timer = null;
  }

  start() {
    this.running = true;
    const poll = async () => {
      if (!this.running) return;
      try {
        await this.processBatch();
      } catch (err) {
        this.logger.error({ err }, 'Outbox relay batch error');
      } finally {
        if (this.running) {
          this.timer = setTimeout(poll, config.timings.outboxPollIntervalMs);
          this.timer.unref();
        }
      }
    };
    poll();
    this.logger.info('Transactional Outbox Relay Worker started');
  }

  stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
  }

  async processBatch(batchSize = 25) {
    await withTransaction(this.pgPool, async (client) => {
      const { rows } = await client.query(
        `SELECT id, topic, partition_key, event_type, payload
         FROM outbox_events
         WHERE status = 'PENDING'
         ORDER BY created_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        [batchSize]
      );

      if (rows.length === 0) return;

      for (const row of rows) {
        const envelope = {
          eventId: row.id,
          eventType: row.event_type,
          payload: row.payload,
          publishedAt: new Date().toISOString(),
        };

        await this.kafkaProducer.send({
          topic: row.topic,
          messages: [
            {
              key: String(row.partition_key),
              value: JSON.stringify(envelope),
            },
          ],
        });

        await client.query(
          `UPDATE outbox_events
           SET status = 'PUBLISHED', published_at = NOW()
           WHERE id = $1`,
          [row.id]
        );
        this.metrics.inc('outbox_events_published_total', 1);
      }
    });
  }
}
