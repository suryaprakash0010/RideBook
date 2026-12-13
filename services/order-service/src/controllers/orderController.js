import express from 'express';
import { z } from 'zod';
import { extractUserFromHeaders, ORDER_STATES, UnauthorizedError } from '@ridebook/shared';

const createOrderSchema = z.object({
  orderType: z.enum(['RIDE', 'DELIVERY', 'PARCEL']).default('RIDE'),
  pickup: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    address: z.string().max(240).optional(),
  }),
  dropoff: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    address: z.string().max(240).optional(),
  }),
  requirePrepayment: z.boolean().optional().default(false),
  autoDispatch: z.boolean().optional().default(true),
});

const transitionSchema = z.object({
  targetStatus: z.enum(Object.values(ORDER_STATES)),
  expectedVersion: z.number().int().positive().optional(),
  note: z.string().max(240).optional(),
});

const cancelSchema = z.object({
  reason: z.string().max(240).optional(),
});

export function createOrderController(orderService) {
  const router = express.Router();

  router.post('/', async (req, res, next) => {
    try {
      const user = extractUserFromHeaders(req);
      if (!user.id) throw new UnauthorizedError('Missing authenticated user context');
      const body = createOrderSchema.parse(req.body);
      const idempotencyKey = req.headers['idempotency-key']
        ? String(req.headers['idempotency-key'])
        : null;

      const result = await orderService.createOrder({ user, body, idempotencyKey });
      res.setHeader('X-Idempotency-Replayed', String(result.replayed));
      res.status(result.statusCode).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/', async (req, res, next) => {
    try {
      const user = extractUserFromHeaders(req);
      if (!user.id) throw new UnauthorizedError('Missing authenticated user context');
      const orders = await orderService.listOrders(user);
      res.json({ count: orders.length, orders });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const order = await orderService.getOrder(req.params.id);
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id/transition', async (req, res, next) => {
    try {
      const user = extractUserFromHeaders(req);
      const data = transitionSchema.parse(req.body);
      const updated = await orderService.transitionOrder({
        orderId: req.params.id,
        targetStatus: data.targetStatus,
        expectedVersion: data.expectedVersion,
        actorId: user.id,
        note: data.note,
      });
      res.json({ order: updated });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/assign-driver', async (req, res, next) => {
    try {
      const driverId = req.body?.driverId;
      if (!driverId) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'driverId required' });
      }
      const updated = await orderService.assignDriver({
        orderId: req.params.id,
        driverId: String(driverId),
      });
      return res.json({ order: updated });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/:id/pay', async (req, res, next) => {
    try {
      const user = extractUserFromHeaders(req);
      const updated = await orderService.processMockPayment({
        orderId: req.params.id,
        actorId: user.id,
      });
      res.json({ paid: true, order: updated });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/cancel', async (req, res, next) => {
    try {
      const user = extractUserFromHeaders(req);
      const data = cancelSchema.parse(req.body || {});
      const result = await orderService.cancelOrderWithSaga({
        orderId: req.params.id,
        reason: data.reason,
        actorId: user.id,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
