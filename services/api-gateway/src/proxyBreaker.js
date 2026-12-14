import CircuitBreaker from 'opossum';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { config } from '@ridebook/shared';

/**
 * Wraps downstream service health checks in an opossum Circuit Breaker
 * and proxies traffic when the circuit is closed/half-open.
 */
export function createCircuitProtectedProxy({ name, target, pathPrefix, logger, metrics }) {
  const breaker = new CircuitBreaker(
    async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      try {
        const res = await fetch(`${target}/health`, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) throw new Error(`${name} unhealthy: ${res.status}`);
        return true;
      } catch (err) {
        clearTimeout(timer);
        throw err;
      }
    },
    {
      timeout: config.gateway.circuitBreakerTimeoutMs,
      errorThresholdPercentage: 60,
      resetTimeout: 10000,
      volumeThreshold: 5,
    }
  );

  breaker.on('open', () => {
    logger.warn({ downstream: name }, 'Circuit breaker OPENED');
    metrics.inc(`circuit_breaker_open_${name.replace(/-/g, '_')}_total`, 1);
  });
  breaker.on('halfOpen', () => logger.info({ downstream: name }, 'Circuit breaker HALF-OPEN'));
  breaker.on('close', () => logger.info({ downstream: name }, 'Circuit breaker CLOSED'));

  const proxy = createProxyMiddleware({
    target,
    changeOrigin: true,
    pathRewrite: (path) => `${pathPrefix}${path}`,
    on: {
      proxyReq: (proxyReq, req) => {
        if (req.user) {
          proxyReq.setHeader('X-User-Id', req.user.id);
          proxyReq.setHeader('X-User-Role', req.user.role);
          proxyReq.setHeader('X-User-Email', req.user.email || '');
        }
      },
      error: (err, _req, res) => {
        logger.error({ err: err.message, downstream: name }, 'Proxy error');
        if (!res.headersSent) {
          res.status(502).json({
            error: 'BAD_GATEWAY',
            message: `Downstream service ${name} is unreachable`,
          });
        }
      },
    },
  });

  const middleware = async (req, res, next) => {
    if (breaker.opened) {
      metrics.inc('circuit_breaker_fast_fail_total', 1);
      return res.status(503).json({
        error: 'SERVICE_UNAVAILABLE',
        message: `Circuit breaker is OPEN for ${name}. Please retry shortly.`,
      });
    }
    try {
      await breaker.fire();
      return proxy(req, res, next);
    } catch (_err) {
      return res.status(503).json({
        error: 'SERVICE_UNAVAILABLE',
        message: `${name} failed health check via circuit breaker`,
      });
    }
  };

  return { middleware, breaker };
}
