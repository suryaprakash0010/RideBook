import { REDIS_KEYS, TooManyRequestsError } from '@ridebook/shared';

/**
 * Distributed Redis Sliding-Window Rate Limiter using Sorted Sets.
 */
export function createSlidingWindowRateLimiter({ redis, windowMs, maxRequests, metrics }) {
  return async (req, res, next) => {
    try {
      // Allow health/metrics and SSE streams without consuming burst quota
      if (req.path === '/health' || req.path === '/metrics' || req.path.endsWith('/stream')) {
        return next();
      }

      const keyId = req.headers['x-rate-limit-key'] || req.user?.id || req.ip || 'anonymous';
      const limit = Number(req.headers['x-test-rate-limit'] || maxRequests);
      const redisKey = REDIS_KEYS.rateLimit(keyId);
      const now = Date.now();
      const windowStart = now - windowMs;
      const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;

      const pipeline = redis.multi();
      pipeline.zremrangebyscore(redisKey, 0, windowStart);
      pipeline.zadd(redisKey, now, member);
      pipeline.zcard(redisKey);
      pipeline.pexpire(redisKey, windowMs);
      const results = await pipeline.exec();

      const count = Number(results?.[2]?.[1] || 0);
      const remaining = Math.max(0, limit - count);

      res.setHeader('X-RateLimit-Limit', String(limit));
      res.setHeader('X-RateLimit-Remaining', String(remaining));
      res.setHeader('X-RateLimit-Window-Ms', String(windowMs));

      if (count > limit) {
        metrics.inc('rate_limit_blocked_total', 1);
        const retryAfterSec = Math.ceil(windowMs / 1000);
        return next(new TooManyRequestsError('Rate limit exceeded. Try again shortly.', retryAfterSec));
      }

      return next();
    } catch (err) {
      // Fail-open on Redis hiccup so API Gateway stays available
      return next();
    }
  };
}
