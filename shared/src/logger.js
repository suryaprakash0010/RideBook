import pino from 'pino';
import { config } from './config.js';

export function createLogger(serviceName) {
  return pino({
    name: serviceName,
    level: config.logLevel,
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label }),
    },
    base: {
      service: serviceName,
      pid: process.pid,
    },
  });
}
