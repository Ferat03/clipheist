export const createRateLimiter = ({ windowMs, max }) => {
  const hits = new Map();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
  }, Math.max(windowMs, 30000));
  sweep.unref?.();

  const take = (key, now = Date.now()) => {
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true, retryAfter: 0 };
    }
    entry.count += 1;
    if (entry.count > max) return { allowed: false, retryAfter: Math.ceil((entry.resetAt - now) / 1000) };
    return { allowed: true, retryAfter: 0 };
  };

  const middleware = (keyFn) => (req, res, next) => {
    const { allowed, retryAfter } = take(keyFn(req));
    if (allowed) return next();
    res.set('Retry-After', String(retryAfter));
    return res.status(429).json({ error: 'Too many requests. Try again in a moment.' });
  };

  return { take, middleware, stop: () => clearInterval(sweep) };
};
