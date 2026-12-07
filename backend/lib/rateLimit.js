// Small in-memory, fixed-window rate limiter (single-process deployments).
// Set RATE_LIMIT_OFF=1 only for automated tests.

function createLimiter({ windowMs, limit, message, keyFn }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (now - entry.startedAt >= windowMs) hits.delete(key);
  }, Math.min(windowMs, 60_000));
  timer.unref();

  function allow(key) {
    if (process.env.RATE_LIMIT_OFF === "1") return true;
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || now - entry.startedAt >= windowMs) {
      hits.set(key, { startedAt: now, count: 1 });
      return true;
    }
    if (entry.count >= limit) return false;
    entry.count += 1;
    return true;
  }

  function middleware(req, res, next) {
    const key = keyFn ? keyFn(req) : req.ip;
    if (!allow(key)) {
      const entry = hits.get(key);
      const left = entry ? windowMs - (Date.now() - entry.startedAt) : windowMs;
      res.set("Retry-After", String(Math.max(1, Math.ceil(left / 1000))));
      return res.status(429).json({ error: message || "Too many requests. Please try again later." });
    }
    next();
  }
  middleware.allow = allow;
  middleware.reset = () => hits.clear();
  return middleware;
}

module.exports = { createLimiter };
