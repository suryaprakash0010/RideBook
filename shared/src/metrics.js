export function createMetricsRegistry(serviceName) {
  const startedAt = Date.now();
  const counters = new Map();
  const gauges = new Map();
  let totalLatencyMs = 0;
  let totalRequests = 0;

  function inc(name, value = 1) {
    counters.set(name, (counters.get(name) || 0) + value);
  }

  function setGauge(name, value) {
    gauges.set(name, value);
  }

  function middleware(req, res, next) {
    const start = Date.now();
    res.on('finish', () => {
      const elapsed = Date.now() - start;
      totalLatencyMs += elapsed;
      totalRequests += 1;
      inc('http_requests_total', 1);
      inc(`http_responses_${Math.floor(res.statusCode / 100)}xx_total`, 1);
    });
    next();
  }

  function renderPrometheus() {
    const mem = process.memoryUsage();
    const lines = [
      `# HELP service_uptime_seconds Uptime of ${serviceName} in seconds`,
      `# TYPE service_uptime_seconds gauge`,
      `service_uptime_seconds{service="${serviceName}"} ${((Date.now() - startedAt) / 1000).toFixed(2)}`,
      `# HELP process_resident_memory_bytes Resident memory in bytes`,
      `# TYPE process_resident_memory_bytes gauge`,
      `process_resident_memory_bytes{service="${serviceName}"} ${mem.rss}`,
      `# HELP http_request_avg_latency_ms Average HTTP latency in ms`,
      `# TYPE http_request_avg_latency_ms gauge`,
      `http_request_avg_latency_ms{service="${serviceName}"} ${totalRequests > 0 ? (totalLatencyMs / totalRequests).toFixed(2) : 0}`,
    ];

    for (const [key, val] of counters.entries()) {
      lines.push(`# TYPE ${key} counter`);
      lines.push(`${key}{service="${serviceName}"} ${val}`);
    }
    for (const [key, val] of gauges.entries()) {
      lines.push(`# TYPE ${key} gauge`);
      lines.push(`${key}{service="${serviceName}"} ${val}`);
    }

    return `${lines.join('\n')}\n`;
  }

  function snapshotJson() {
    const mem = process.memoryUsage();
    return {
      service: serviceName,
      uptimeSec: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
      rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
      heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
      avgLatencyMs: totalRequests > 0 ? Number((totalLatencyMs / totalRequests).toFixed(2)) : 0,
      counters: Object.fromEntries(counters),
      gauges: Object.fromEntries(gauges),
    };
  }

  return { inc, setGauge, middleware, renderPrometheus, snapshotJson };
}
