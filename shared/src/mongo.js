import mongoose from 'mongoose';
import { config } from './config.js';

export async function connectMongo(logger = null) {
  mongoose.set('strictQuery', true);
  await mongoose.connect(config.mongo.uri, {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 5000,
  });
  if (logger) logger.info({ uri: config.mongo.uri }, 'MongoDB connected');
  return mongoose.connection;
}

export async function disconnectMongo() {
  await mongoose.disconnect();
}
