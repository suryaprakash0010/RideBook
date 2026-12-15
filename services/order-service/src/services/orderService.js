import crypto from 'crypto';
import {
  config,
  ORDER_STATES,
  assertOrderTransition,
  getH3Cell,
  getOsrmRoute,
  REDIS_KEYS,
  RMQ,
  publishPersistent,
  NotFoundError,
} from '@ridebook/shared';

export class OrderService {
  constructor({ orderRepo, redis, rmqChannel, logger, metrics }) {
    this.orderRepo = orderRepo;
    this.redis = redis;
    this.rmqChannel = rmqChannel;
    this.logger = logger;
    this.metrics = metrics;
  }

  async createOrder({ user, body, idempotencyKey }) {
    const h3PickupCell = getH3Cell(body.pickup.lat, body.pickup.lng);
    const surgeData = await this.redis.hgetall(REDIS_KEYS.h3Surge(h3PickupCell));
    const surgeMultiplier = Math.max(1.0, Number(surgeData?.multiplier || 1.0));

    const route = await getOsrmRoute(
      body.pickup.lat,
      body.pickup.lng,
      body.dropoff.lat,
      body.dropoff.lng,
      2000
    );
    const baseFare = body.orderType === 'PARCEL' ? 60 : body.orderType === 'DELIVERY' ? 45 : 50;
    const perKm = body.orderType === 'PARCEL' ? 10 : 14;
    const fareAmount = Number(((baseFare + route.distanceKm * perKm) * surgeMultiplier).toFixed(2));

    const initialStatus = body.requirePrepayment
      ? ORDER_STATES.PAYMENT_PENDING
      : ORDER_STATES.PLACED;

    let awbNumber = null;
    if (body.orderType === 'PARCEL') {
      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const rand = Math.floor(1000 + Math.random() * 9000);
      awbNumber = `OMNI-${dateStr}-${rand}`;
    }

    const result = await this.orderRepo.createOrderWithOutbox({
      orderData: {
        orderType: body.orderType,
        riderId: user.id,
        status: initialStatus,
        pickupLat: body.pickup.lat,
        pickupLng: body.pickup.lng,
        pickupAddress: body.pickup.address || 'Pickup Location',
        dropoffLat: body.dropoff.lat,
        dropoffLng: body.dropoff.lng,
        dropoffAddress: body.dropoff.address || 'Dropoff Location',
        h3PickupCell,
        fareAmount,
        surgeMultiplier,
        awbNumber,
      },
      idempotencyKey,
      requestPath: '/orders',
    });

    if (result.replayed) {
      this.metrics.inc('orders_idempotency_replayed_total', 1);
      return { ...result, route };
    }

    this.metrics.inc('orders_created_total', 1);
    const order = result.order;

    // Schedule 10-minute RabbitMQ Delay Queue auto-cancellation if unpaid
    if (initialStatus === ORDER_STATES.PAYMENT_PENDING) {
      publishPersistent(this.rmqChannel, RMQ.EXCHANGES.DELAY, RMQ.ROUTING_KEYS.DELAY_UNPAID, {
        orderId: order.id,
        riderId: order.rider_id,
        scheduledAt: Date.now(),
      });
    }

    // Notify rider via Priority Queue
    publishPersistent(
      this.rmqChannel,
      RMQ.EXCHANGES.DIRECT,
      RMQ.ROUTING_KEYS.NOTIFY_ORDER,
      {
        orderId: order.id,
        userId: order.rider_id,
        channel: 'PUSH',
        title: `Order ${order.order_type} Created`,
        message: `Order ${order.id.slice(0, 8)} placed (INR ${fareAmount}, ${surgeMultiplier}x surge).`,
      },
      { priority: 6 }
    );

    // If RIDE or DELIVERY and immediately PLACED, fire non-blocking dispatch match
    let dispatchResult = null;
    if (body.autoDispatch !== false && initialStatus === ORDER_STATES.PLACED && body.orderType !== 'PARCEL') {
      try {
        const res = await fetch(`${config.services.dispatch}/dispatch/match`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: order.id,
            pickup: body.pickup,
            dropoff: body.dropoff,
            fareAmount,
          }),
        });
        if (res.ok) dispatchResult = await res.json();
      } catch (err) {
        this.logger.warn({ err: err.message, orderId: order.id }, 'Auto-dispatch call failed');
      }
    }

    return { replayed: false, statusCode: 201, order, route, dispatchResult };
  }

  async getOrder(orderId) {
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new NotFoundError(`Order ${orderId} not found`);
    return order;
  }

  async listOrders(user) {
    return this.orderRepo.listByUser(user.id, user.role);
  }

  async transitionOrder({ orderId, targetStatus, expectedVersion, actorId, note }) {
    const current = await this.getOrder(orderId);
    assertOrderTransition(current.status, targetStatus);

    const versionToUse = expectedVersion ?? current.version;
    const updated = await this.orderRepo.transitionOrderWithOutbox({
      orderId,
      fromStatus: current.status,
      toStatus: targetStatus,
      expectedVersion: versionToUse,
      actorId,
      note: note || `Transitioned to ${targetStatus}`,
    });

    // Clear driver's activeOrderId when trip ends
    if (
      updated.driver_id &&
      (targetStatus === ORDER_STATES.DELIVERED || targetStatus === ORDER_STATES.CANCELLED)
    ) {
      await this.redis.hset(REDIS_KEYS.driverMeta(updated.driver_id), 'activeOrderId', '');
    }

    // Trigger PDF invoice generation on DELIVERED
    if (targetStatus === ORDER_STATES.DELIVERED) {
      publishPersistent(this.rmqChannel, RMQ.EXCHANGES.TOPIC, RMQ.ROUTING_KEYS.INVOICE_GENERATE, {
        orderId: updated.id,
        orderType: updated.order_type,
        riderId: updated.rider_id,
        driverId: updated.driver_id,
        fareAmount: Number(updated.fare_amount),
        surgeMultiplier: Number(updated.surge_multiplier),
        pickupAddress: updated.pickup_address,
        dropoffAddress: updated.dropoff_address,
        completedAt: new Date().toISOString(),
      });
    }

    this.metrics.inc(`orders_transitioned_${targetStatus.toLowerCase()}_total`, 1);
    return updated;
  }

  async assignDriver({ orderId, driverId }) {
    const current = await this.getOrder(orderId);
    assertOrderTransition(current.status, ORDER_STATES.ACCEPTED);

    // Ensure driver row exists (or auto-provision if valid user) to avoid FK 500 errors
    const { rows: driverRows } = await this.orderRepo.pgPool.query(
      'SELECT id FROM drivers WHERE id = $1',
      [driverId]
    );
    if (driverRows.length === 0) {
      const { rows: userRows } = await this.orderRepo.pgPool.query(
        'SELECT id, role FROM users WHERE id = $1',
        [driverId]
      );
      if (userRows.length === 0) {
        throw new NotFoundError(`Driver ${driverId} not found in database; please re-authenticate`);
      }
      const plate = `OD-${Math.floor(1000 + Math.random() * 9000)}`;
      await this.orderRepo.pgPool.query(
        `INSERT INTO drivers (id, vehicle_type, vehicle_plate, is_online)
         VALUES ($1, 'SEDAN', $2, TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [driverId, plate]
      );
    }

    return this.orderRepo.transitionOrderWithOutbox({
      orderId,
      fromStatus: current.status,
      toStatus: ORDER_STATES.ACCEPTED,
      expectedVersion: current.version,
      driverId,
      actorId: driverId,
      note: `Driver ${driverId} accepted dispatch offer`,
    });
  }

  /**
   * Mock Payment Provider webhook handler.
   */
  async processMockPayment({ orderId, actorId }) {
    const current = await this.getOrder(orderId);
    const targetStatus =
      current.status === ORDER_STATES.PAYMENT_PENDING
        ? ORDER_STATES.ACCEPTED
        : current.status;

    if (current.status === ORDER_STATES.PAYMENT_PENDING) {
      assertOrderTransition(current.status, ORDER_STATES.ACCEPTED);
      const updated = await this.orderRepo.transitionOrderWithOutbox({
        orderId,
        fromStatus: current.status,
        toStatus: ORDER_STATES.ACCEPTED,
        expectedVersion: current.version,
        actorId,
        note: 'Mock payment webhook confirmed',
        ledgerEntry: {
          entryType: 'CHARGE',
          amount: Number(current.fare_amount),
          providerRef: `MOCK-PAY-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        },
      });
      return updated;
    }

    // If order was already PLACED/ACCEPTED, record payment charge cleanly
    await this.orderRepo.pgPool.query(
      `INSERT INTO payment_ledger (order_id, entry_type, amount, currency, provider_ref, status)
       VALUES ($1, 'CHARGE', $2, 'INR', $3, 'COMPLETED')`,
      [
        orderId,
        Number(current.fare_amount),
        `MOCK-PAY-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      ]
    );
    return current;
  }

  /**
   * Cancels order and executes Saga Compensating Refund if payment was previously charged.
   */
  async cancelOrderWithSaga({ orderId, reason, actorId }) {
    const current = await this.getOrder(orderId);
    assertOrderTransition(current.status, ORDER_STATES.CANCELLED);

    const cancelled = await this.orderRepo.transitionOrderWithOutbox({
      orderId,
      fromStatus: current.status,
      toStatus: ORDER_STATES.CANCELLED,
      expectedVersion: current.version,
      cancelReason: reason || 'Cancelled by user',
      actorId,
      note: `Order cancelled: ${reason || 'Cancelled by user'}`,
    });

    if (cancelled.driver_id) {
      await this.redis.hset(REDIS_KEYS.driverMeta(cancelled.driver_id), 'activeOrderId', '');
    }

    // Saga compensation: if a completed CHARGE exists, refund and transition to REFUNDED
    const charge = await this.orderRepo.hasCompletedCharge(orderId);
    let finalOrder = cancelled;
    let refunded = false;

    if (charge) {
      finalOrder = await this.orderRepo.transitionOrderWithOutbox({
        orderId,
        fromStatus: ORDER_STATES.CANCELLED,
        toStatus: ORDER_STATES.REFUNDED,
        expectedVersion: cancelled.version,
        actorId: 'saga-compensator',
        note: `Saga compensating refund of INR ${charge.amount} issued`,
        ledgerEntry: {
          entryType: 'REFUND',
          amount: Number(charge.amount),
          providerRef: `MOCK-REFUND-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        },
      });
      refunded = true;
      this.metrics.inc('saga_compensating_refunds_total', 1);

      publishPersistent(
        this.rmqChannel,
        RMQ.EXCHANGES.DIRECT,
        RMQ.ROUTING_KEYS.NOTIFY_ORDER,
        {
          orderId,
          userId: finalOrder.rider_id,
          channel: 'SMS',
          title: 'Refund Initiated',
          message: `Saga refund of INR ${charge.amount} processed for cancelled order ${orderId.slice(0, 8)}.`,
        },
        { priority: 9 }
      );
    }

    return { order: finalOrder, sagaRefundTriggered: refunded };
  }

  async handleUnpaidTimeout(orderId) {
    const current = await this.orderRepo.findById(orderId);
    if (!current || current.status !== ORDER_STATES.PAYMENT_PENDING) return;
    this.logger.info({ orderId }, 'Auto-cancelling unpaid order after 10m RabbitMQ delay');
    await this.cancelOrderWithSaga({
      orderId,
      reason: 'Auto-cancelled: payment timeout (10 minutes)',
      actorId: 'system-unpaid-timeout',
    });
  }
}
