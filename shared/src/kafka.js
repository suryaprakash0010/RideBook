import { Kafka, logLevel } from 'kafkajs';
import { config } from './config.js';

export const KAFKA_TOPICS = Object.freeze({
  RIDER_GPS_PINGS: 'rider-gps-pings',
  ORDER_EVENTS: 'order-events',
  DEAD_LETTER: 'dead-letter-topic',
});

export function createKafkaClient(serviceName) {
  return new Kafka({
    clientId: `${config.kafka.clientId}-${serviceName}`,
    brokers: config.kafka.brokers,
    logLevel: logLevel.WARN,
    retry: {
      initialRetryTime: 300,
      retries: 10,
    },
  });
}

export async function ensureKafkaTopics(kafka, logger = null) {
  const admin = kafka.admin();
  await admin.connect();
  try {
    const existing = await admin.listTopics();
    const desired = [
      { topic: KAFKA_TOPICS.RIDER_GPS_PINGS, numPartitions: 6, replicationFactor: 1 },
      { topic: KAFKA_TOPICS.ORDER_EVENTS, numPartitions: 6, replicationFactor: 1 },
      { topic: KAFKA_TOPICS.DEAD_LETTER, numPartitions: 3, replicationFactor: 1 },
    ];
    const toCreate = desired.filter((t) => !existing.includes(t.topic));
    if (toCreate.length > 0) {
      await admin.createTopics({ topics: toCreate, waitForLeaders: true });
      if (logger) logger.info({ topics: toCreate.map((t) => t.topic) }, 'Created Kafka topics');
    }
  } finally {
    await admin.disconnect();
  }
}

export async function sendToKafkaDLT(producer, { originalTopic, originalKey, payload, error, service }) {
  await producer.send({
    topic: KAFKA_TOPICS.DEAD_LETTER,
    messages: [
      {
        key: String(originalKey || 'unknown'),
        value: JSON.stringify({
          originalTopic,
          originalKey,
          service,
          error: error?.message || String(error),
          failedAt: new Date().toISOString(),
          payload,
        }),
      },
    ],
  });
}
