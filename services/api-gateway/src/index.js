import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import {
  config,
  createLogger,
  createMetricsRegistry,
  createErrorHandler,
  registerGracefulShutdown,
  createRedisClient,
  REDIS_KEYS,
  createPgPool,
  verifyToken,
  haversineKm,
} from '@ridebook/shared';
import { createSlidingWindowRateLimiter } from './rateLimiter.js';
import { createAuthRouter } from './authRoutes.js';
import { createCircuitProtectedProxy } from './proxyBreaker.js';

const SERVICE_NAME = 'api-gateway';
const logger = createLogger(SERVICE_NAME);
const metrics = createMetricsRegistry(SERVICE_NAME);

const redis = createRedisClient(SERVICE_NAME, logger);
const pgPool = createPgPool(logger);

const app = express();
app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(cors({ origin: true, credentials: true }));
app.use(metrics.middleware);

app.get('/', (_req, res) => {
  res.json({
    service: SERVICE_NAME,
    status: 'ok',
    health: '/health',
    api: '/api',
  });
});

// Optional JWT extraction for every request (strict enforcement on protected routes below)
function jwtMiddleware(req, _res, next) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const decoded = verifyToken(authHeader.slice(7));
      req.user = {
        id: decoded.sub,
        email: decoded.email,
        role: decoded.role,
      };
    } catch (err) {
      return next(err);
    }
  }
  return next();
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Valid Bearer JWT token is required',
    });
  }
  return next();
}

app.use(jwtMiddleware);
app.use(
  createSlidingWindowRateLimiter({
    redis,
    windowMs: config.gateway.rateLimitWindowMs,
    maxRequests: config.gateway.rateLimitMaxRequests,
    metrics,
  })
);

// Health & Metrics
app.get('/health', (_req, res) => res.json({ status: 'ok', service: SERVICE_NAME }));
app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: SERVICE_NAME }));
app.get('/metrics', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; version=0.0.4');
  res.send(metrics.renderPrometheus());
});
app.get('/api/metrics', (_req, res) => res.json(metrics.snapshotJson()));

// Auth routes (need JSON body parser locally; proxies stream raw body)
app.use('/api/auth', express.json(), createAuthRouter({ pgPool }));

// Aggregated System Health & Metrics for Ops Admin Dashboard
app.get('/api/system/status', async (_req, res) => {
  const targets = [
    { name: 'api-gateway', url: `http://localhost:${config.ports.apiGateway}` },
    { name: 'ws-gateway-1', url: process.env.WS_GATEWAY_1_URL || `http://localhost:${config.ports.wsGateway1}` },
    { name: 'ws-gateway-2', url: process.env.WS_GATEWAY_2_URL || `http://localhost:${config.ports.wsGateway2}` },
    { name: 'location-service', url: config.services.location },
    { name: 'dispatch-service', url: config.services.dispatch },
    { name: 'order-service', url: config.services.order },
    { name: 'tracking-service', url: config.services.tracking },
    { name: 'notification-worker', url: config.services.notification },
  ];

  const results = await Promise.all(
    targets.map(async (svc) => {
      const started = Date.now();
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1500);
        const [healthRes, metricsRes] = await Promise.all([
          fetch(`${svc.url}/health`, { signal: controller.signal }),
          fetch(`${svc.url}/metrics/json`, { signal: controller.signal }).catch(() => null),
        ]);
        clearTimeout(timer);
        const healthJson = healthRes.ok ? await healthRes.json() : { status: 'degraded' };
        const metricsJson = metricsRes && metricsRes.ok ? await metricsRes.json() : null;
        return {
          service: svc.name,
          status: healthRes.ok ? 'UP' : 'DEGRADED',
          latencyMs: Date.now() - started,
          details: healthJson,
          metrics: metricsJson,
        };
      } catch (err) {
        return {
          service: svc.name,
          status: 'DOWN',
          latencyMs: Date.now() - started,
          error: err.message,
        };
      }
    })
  );

  res.json({
    timestamp: new Date().toISOString(),
    services: results,
    circuitBreakers: Object.fromEntries(
      Object.entries(breakers).map(([k, b]) => [
        k,
        { state: b.opened ? 'OPEN' : b.halfOpen ? 'HALF_OPEN' : 'CLOSED', stats: b.stats },
      ])
    ),
  });
});

const RAJASTHAN_HUBS = [
  { id: 'jaipur', name: 'Jaipur', lat: 26.9124, lng: 75.7873 },
  { id: 'ajmer', name: 'Ajmer', lat: 26.4499, lng: 74.6399 },
  { id: 'bhilwara', name: 'Bhilwara', lat: 25.3407, lng: 74.6313 },
  { id: 'chittorgarh', name: 'Chittorgarh', lat: 24.8887, lng: 74.6269 },
  { id: 'udaipur', name: 'Udaipur', lat: 24.5854, lng: 73.7125 },
  { id: 'jodhpur', name: 'Jodhpur', lat: 26.2389, lng: 73.0243 },
];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveDriverHubName(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return 'Other';
  let best = null;
  let bestDist = Infinity;
  for (const hub of RAJASTHAN_HUBS) {
    const dist = haversineKm(lat, lng, hub.lat, hub.lng);
    if (dist < bestDist) {
      bestDist = dist;
      best = hub;
    }
  }
  return best && bestDist <= 120 ? best.name : 'Other';
}

function resolveOrderCity(address) {
  const text = String(address || '').trim();
  if (!text) return 'Unknown';
  const lower = text.toLowerCase();
  for (const hub of RAJASTHAN_HUBS) {
    if (lower.includes(hub.name.toLowerCase())) {
      return hub.name;
    }
  }
  const parts = text.split(',').map((p) => p.trim()).filter(Boolean);
  return parts[parts.length - 1] || text;
}

function sanitizeTimeZone(rawTz) {
  const candidate = String(rawTz || 'Asia/Kolkata').trim() || 'Asia/Kolkata';
  try {
    Intl.DateTimeFormat(undefined, { timeZone: candidate });
    return candidate;
  } catch {
    return 'Asia/Kolkata';
  }
}

// Real-time Ops Dashboard Overview (PostgreSQL orders + Redis live driver heartbeats)
app.get('/api/ops/overview', async (req, res, next) => {
  try {
    const city = String(req.query.city || 'ALL').trim() || 'ALL';
    const tz = sanitizeTimeZone(req.query.tz);

    // 1. Live online drivers from Redis heartbeats
    const heartbeatKeys = await redis.keys('driver:heartbeat:*');
    const driverIds = heartbeatKeys
      .map((k) => k.slice('driver:heartbeat:'.length))
      .filter((id) => id && id !== 'driver-1');

    const metas = await Promise.all(
      driverIds.map((id) => redis.hgetall(REDIS_KEYS.driverMeta(id)).catch(() => ({})))
    );

    const uuidDriverIds = driverIds.filter((id) => UUID_REGEX.test(id));
    let driverProfileMap = new Map();
    if (uuidDriverIds.length > 0) {
      const { rows: profileRows } = await pgPool.query(
        `SELECT u.id, u.full_name, d.vehicle_type, d.vehicle_plate, d.rating
         FROM users u
         LEFT JOIN drivers d ON d.id = u.id
         WHERE u.id = ANY($1::uuid[])`,
        [uuidDriverIds]
      );
      driverProfileMap = new Map(profileRows.map((r) => [r.id, r]));
    }

    const allOnlineDrivers = driverIds.map((id, idx) => {
      const meta = metas[idx] || {};
      const profile = driverProfileMap.get(id);
      const lat = meta.lat !== undefined && meta.lat !== '' ? Number(meta.lat) : null;
      const lng = meta.lng !== undefined && meta.lng !== '' ? Number(meta.lng) : null;
      return {
        driverId: id,
        name: profile?.full_name || id,
        vehicleType: meta.vehicleType || profile?.vehicle_type || 'SEDAN',
        vehiclePlate: profile?.vehicle_plate || null,
        rating: profile?.rating ? Number(profile.rating) : null,
        lat,
        lng,
        speedKmh: meta.speedKmh !== undefined ? Number(meta.speedKmh) : 0,
        activeOrderId: meta.activeOrderId || null,
        hubName: resolveDriverHubName(lat, lng),
        lastPingAt: meta.ts ? Number(meta.ts) : null,
      };
    });

    const hubs = RAJASTHAN_HUBS.map((hub) => ({
      ...hub,
      drivers: allOnlineDrivers.filter((d) => d.hubName === hub.name).length,
    }));

    const filteredDrivers =
      city === 'ALL'
        ? allOnlineDrivers
        : allOnlineDrivers.filter((d) => d.hubName.toLowerCase() === city.toLowerCase());

    // 2. Real orders, active counts, and today's revenue from PostgreSQL
    const isAll = city === 'ALL';
    const summaryParams = isAll ? [tz] : [tz, `%${city}%`];
    const cityCondition = isAll ? '' : 'WHERE o.pickup_address ILIKE $2';

    const { rows: summaryRows } = await pgPool.query(
      `SELECT
         COUNT(*) FILTER (
           WHERE o.order_type = 'RIDE'
             AND (
               o.status IN ('ACCEPTED', 'PREPARING_OR_ENROUTE', 'PICKED_UP')
               OR (
                 o.status IN ('PLACED', 'PAYMENT_PENDING')
                 AND o.created_at >= NOW() - INTERVAL '5 minutes'
               )
             )
         )::int AS active_rides,
         COUNT(*) FILTER (
           WHERE o.order_type IN ('DELIVERY', 'PARCEL', 'COURIER')
             AND (
               o.status IN ('ACCEPTED', 'PREPARING_OR_ENROUTE', 'PICKED_UP')
               OR (
                 o.status IN ('PLACED', 'PAYMENT_PENDING')
                 AND o.created_at >= NOW() - INTERVAL '5 minutes'
               )
             )
         )::int AS active_couriers,
         COALESCE(SUM(o.fare_amount) FILTER (
           WHERE o.status = 'DELIVERED'
             AND (COALESCE(o.updated_at, o.created_at) AT TIME ZONE $1)::date = (NOW() AT TIME ZONE $1)::date
         ), 0)::float AS todays_revenue,
         COUNT(*) FILTER (
           WHERE o.status = 'DELIVERED'
             AND (COALESCE(o.updated_at, o.created_at) AT TIME ZONE $1)::date = (NOW() AT TIME ZONE $1)::date
         )::int AS completed_today,
         COUNT(*)::int AS total_orders
       FROM orders o
       ${cityCondition}`,
      summaryParams
    );

    const stats = summaryRows[0] || {
      active_rides: 0,
      active_couriers: 0,
      todays_revenue: 0,
      completed_today: 0,
      total_orders: 0,
    };

    const orderParams = isAll ? [] : [`%${city}%`];
    const orderWhere = isAll ? '' : 'WHERE o.pickup_address ILIKE $1';

    const { rows: orderRows } = await pgPool.query(
      `SELECT o.id, o.order_type, o.status, o.pickup_address, o.dropoff_address,
              o.pickup_lat, o.pickup_lng, o.dropoff_lat, o.dropoff_lng,
              o.fare_amount, o.surge_multiplier, o.awb_number,
              o.driver_id, d.full_name AS driver_name,
              o.rider_id, r.full_name AS rider_name,
              o.created_at, o.updated_at
       FROM orders o
       LEFT JOIN users d ON d.id = o.driver_id
       LEFT JOIN users r ON r.id = o.rider_id
       ${orderWhere}
       ORDER BY o.created_at DESC
       LIMIT 50`,
      orderParams
    );

    res.json({
      cityFilter: city,
      timezone: tz,
      timestamp: new Date().toISOString(),
      summary: {
        onlineDrivers: filteredDrivers.length,
        totalOnlineDrivers: allOnlineDrivers.length,
        activeRides: stats.active_rides,
        activeCouriers: stats.active_couriers,
        todaysRevenue: Number(stats.todays_revenue || 0),
        completedToday: stats.completed_today,
        totalOrders: stats.total_orders,
      },
      hubs,
      onlineDrivers: filteredDrivers,
      orders: orderRows.map((o) => ({
        id: o.id,
        orderType: o.order_type,
        city: resolveOrderCity(o.pickup_address),
        pickupAddress: o.pickup_address,
        dropoffAddress: o.dropoff_address,
        pickupLat: o.pickup_lat,
        pickupLng: o.pickup_lng,
        dropoffLat: o.dropoff_lat,
        dropoffLng: o.dropoff_lng,
        driverId: o.driver_id,
        driverName: o.driver_name || (o.driver_id ? 'Driver Assigned' : 'Unassigned'),
        riderId: o.rider_id,
        riderName: o.rider_name || 'Rider',
        fare: Number(o.fare_amount || 0),
        surgeMultiplier: Number(o.surge_multiplier || 1),
        awbNumber: o.awb_number || null,
        status: o.status,
        createdAt: o.created_at,
        updatedAt: o.updated_at,
      })),
    });
  } catch (err) {
    next(err);
  }
});

app.get('/metrics/json', (_req, res) => res.json(metrics.snapshotJson()));

// Downstream Circuit-Protected Proxies
const orderProxy = createCircuitProtectedProxy({
  name: 'order-service',
  target: config.services.order,
  pathPrefix: '/orders',
  logger,
  metrics,
});
const dispatchProxy = createCircuitProtectedProxy({
  name: 'dispatch-service',
  target: config.services.dispatch,
  pathPrefix: '/dispatch',
  logger,
  metrics,
});
const locationProxy = createCircuitProtectedProxy({
  name: 'location-service',
  target: config.services.location,
  pathPrefix: '/location',
  logger,
  metrics,
});
const trackingProxy = createCircuitProtectedProxy({
  name: 'tracking-service',
  target: config.services.tracking,
  pathPrefix: '/tracking',
  logger,
  metrics,
});
const notificationProxy = createCircuitProtectedProxy({
  name: 'notification-worker',
  target: config.services.notification,
  pathPrefix: '/notifications',
  logger,
  metrics,
});

const breakers = {
  'order-service': orderProxy.breaker,
  'dispatch-service': dispatchProxy.breaker,
  'location-service': locationProxy.breaker,
  'tracking-service': trackingProxy.breaker,
  'notification-worker': notificationProxy.breaker,
};

// Protected routes require JWT; public parcel tracking & live surge read are accessible
app.use('/api/orders', requireAuth, orderProxy.middleware);
app.use('/api/dispatch', dispatchProxy.middleware);
app.use('/api/location', locationProxy.middleware);
app.use('/api/tracking', trackingProxy.middleware);
app.use('/api/notifications', notificationProxy.middleware);

app.use(createErrorHandler(logger));

const port = Number(process.env.PORT || config.ports.apiGateway);
const server = app.listen(port, () => {
  logger.info({ port }, 'API Gateway listening');
});

registerGracefulShutdown(logger, async () => {
  await new Promise((resolve) => server.close(resolve));
  await redis.quit();
  await pgPool.end();
});
