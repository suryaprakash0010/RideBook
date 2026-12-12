import pg from 'pg';
import { config } from './config.js';

const { Pool } = pg;

export function createPgPool(logger = null) {
  const pool = new Pool({
    connectionString: config.postgres.connectionString,
    max: 15,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });

  pool.on('error', (err) => {
    if (logger) logger.error({ err }, 'Unexpected PostgreSQL pool error');
  });

  return pool;
}

export async function withTransaction(pool, workFn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await workFn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
