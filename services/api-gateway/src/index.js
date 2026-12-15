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
  createPgPool,
  verifyToken,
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
    { name: 'ws-gateway-1', url: `http://localhost:${config.ports.wsGateway1}` },
    { name: 'ws-gateway-2', url: `http://localhost:${config.ports.wsGateway2}` },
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
