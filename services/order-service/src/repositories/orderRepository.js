import { withTransaction, ConflictError, NotFoundError } from '@ridebook/shared';

export class OrderRepository {
  constructor(pgPool) {
    this.pgPool = pgPool;
  }

  async findIdempotencyRecord(key) {
    const { rows } = await this.pgPool.query(
      'SELECT key, status_code, response_body FROM idempotency_keys WHERE key = $1',
      [key]
    );
    return rows[0] || null;
  }

  async findById(orderId) {
    const { rows } = await this.pgPool.query('SELECT * FROM orders WHERE id = $1', [orderId]);
    return rows[0] || null;
  }

  async listByUser(userId, role, limit = 50) {
    if (role === 'ADMIN') {
      const { rows } = await this.pgPool.query(
        'SELECT * FROM orders ORDER BY created_at DESC LIMIT $1',
        [limit]
      );
      return rows;
    }
    const { rows } = await this.pgPool.query(
      'SELECT * FROM orders WHERE rider_id = $1 OR driver_id = $1 ORDER BY created_at DESC LIMIT $2',
      [userId, limit]
    );
    return rows;
  }

  /**
   * Creates an order + transactional outbox event + optional idempotency key in a single ACID tx.
   */
  async createOrderWithOutbox({ orderData, idempotencyKey, requestPath }) {
    return withTransaction(this.pgPool, async (client) => {
      if (idempotencyKey) {
        const existing = await client.query(
          'SELECT status_code, response_body FROM idempotency_keys WHERE key = $1 FOR UPDATE',
          [idempotencyKey]
        );
        if (existing.rows.length > 0) {
          return {
            replayed: true,
            statusCode: existing.rows[0].status_code,
            order: existing.rows[0].response_body,
          };
        }
      }

      const { rows } = await client.query(
        `INSERT INTO orders (
          order_type, rider_id, status, version,
          pickup_lat, pickup_lng, pickup_address,
          dropoff_lat, dropoff_lng, dropoff_address,
          h3_pickup_cell, fare_amount, surge_multiplier, awb_number
        ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        RETURNING *`,
        [
          orderData.orderType,
          orderData.riderId,
          orderData.status,
          orderData.pickupLat,
          orderData.pickupLng,
          orderData.pickupAddress,
          orderData.dropoffLat,
          orderData.dropoffLng,
          orderData.dropoffAddress,
          orderData.h3PickupCell,
          orderData.fareAmount,
          orderData.surgeMultiplier,
          orderData.awbNumber || null,
        ]
      );
      const order = rows[0];

      await client.query(
        `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, topic, partition_key, payload)
         VALUES ('ORDER', $1::uuid, 'ORDER_PLACED', 'order-events', $1::text, $2::jsonb)`,
        [
          order.id,
          JSON.stringify({
            orderId: order.id,
            orderType: order.order_type,
            riderId: order.rider_id,
            driverId: order.driver_id,
            status: order.status,
            stateVersion: order.version,
            fareAmount: Number(order.fare_amount),
            surgeMultiplier: Number(order.surge_multiplier),
            h3PickupCell: order.h3_pickup_cell,
            awbNumber: order.awb_number,
            pickup: {
              lat: order.pickup_lat,
              lng: order.pickup_lng,
              address: order.pickup_address,
            },
            dropoff: {
              lat: order.dropoff_lat,
              lng: order.dropoff_lng,
              address: order.dropoff_address,
            },
            timestamp: new Date().toISOString(),
          }),
        ]
      );

      if (idempotencyKey) {
        await client.query(
          `INSERT INTO idempotency_keys (key, user_id, request_path, status_code, response_body)
           VALUES ($1, $2, $3, 201, $4::jsonb)`,
          [idempotencyKey, orderData.riderId, requestPath, JSON.stringify(order)]
        );
      }

      return { replayed: false, statusCode: 201, order };
    });
  }

  /**
   * Optimistic Locking FSM transition + Outbox insert + optional Payment/Refund ledger entry.
   */
  async transitionOrderWithOutbox({
    orderId,
    fromStatus,
    toStatus,
    expectedVersion,
    driverId = undefined,
    cancelReason = undefined,
    actorId = null,
    note = '',
    ledgerEntry = null,
  }) {
    return withTransaction(this.pgPool, async (client) => {
      const setClauses = ['status = $4', 'version = version + 1', 'updated_at = NOW()'];
      const params = [orderId, fromStatus, expectedVersion, toStatus];

      if (driverId !== undefined) {
        params.push(driverId);
        setClauses.push(`driver_id = $${params.length}`);
      }
      if (cancelReason !== undefined) {
        params.push(cancelReason);
        setClauses.push(`cancel_reason = $${params.length}`);
      }

      const updateSql = `
        UPDATE orders
        SET ${setClauses.join(', ')}
        WHERE id = $1 AND status = $2 AND version = $3
        RETURNING *
      `;
      const { rows } = await client.query(updateSql, params);

      if (rows.length === 0) {
        const current = await client.query('SELECT id, status, version FROM orders WHERE id = $1', [
          orderId,
        ]);
        if (current.rows.length === 0) {
          throw new NotFoundError(`Order ${orderId} not found`);
        }
        throw new ConflictError('Optimistic lock conflict: order was modified concurrently', {
          expectedStatus: fromStatus,
          expectedVersion,
          actualStatus: current.rows[0].status,
          actualVersion: current.rows[0].version,
        });
      }

      const updated = rows[0];

      if (ledgerEntry) {
        await client.query(
          `INSERT INTO payment_ledger (order_id, entry_type, amount, currency, provider_ref, status)
           VALUES ($1, $2, $3, 'INR', $4, 'COMPLETED')`,
          [orderId, ledgerEntry.entryType, ledgerEntry.amount, ledgerEntry.providerRef]
        );
      }

      await client.query(
        `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, topic, partition_key, payload)
         VALUES ('ORDER', $1::uuid, $2, 'order-events', $1::text, $3::jsonb)`,
        [
          updated.id,
          `ORDER_${toStatus}`,
          JSON.stringify({
            orderId: updated.id,
            orderType: updated.order_type,
            riderId: updated.rider_id,
            driverId: updated.driver_id,
            status: updated.status,
            stateVersion: updated.version,
            fareAmount: Number(updated.fare_amount),
            surgeMultiplier: Number(updated.surge_multiplier),
            cancelReason: updated.cancel_reason,
            actorId,
            note,
            timestamp: new Date().toISOString(),
          }),
        ]
      );

      return updated;
    });
  }

  async hasCompletedCharge(orderId) {
    const { rows } = await this.pgPool.query(
      `SELECT id, amount FROM payment_ledger
       WHERE order_id = $1 AND entry_type = 'CHARGE' AND status = 'COMPLETED'
       LIMIT 1`,
      [orderId]
    );
    return rows[0] || null;
  }
}
