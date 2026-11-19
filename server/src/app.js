import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import compression from 'compression';
import express from 'express';

import { SESSION_COOKIE, findSessionUser, parseCookies } from './lib/auth.js';
import { createRateLimiter } from './lib/rateLimit.js';
import { authRoutes, toMe } from './routes/auth.js';
import { billingRoutes } from './routes/billing.js';
import { clipRoutes, demoClipRoutes, exportRoutes } from './routes/clips.js';
import { jobRoutes } from './routes/jobs.js';

const DEMO_FILE = new URL('./demo.json', import.meta.url);

const securityHeaders = (isProd) => (_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' https://www.youtube.com https://s.ytimg.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: https://i.ytimg.com https://*.ggpht.com",
      "frame-src https://www.youtube-nocookie.com https://www.youtube.com",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self' https://checkout.stripe.com"
    ].join('; ')
  });
  if (isProd) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
};

const sameOrigin = (config) => (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.path === '/billing/webhook') return next();
  const origin = req.headers.origin;
  if (!origin) return next();
  const allowed = new Set([config.appOrigin, `${req.protocol}://${req.headers.host}`]);
  return allowed.has(origin) ? next() : res.status(403).json({ error: 'Cross-site request blocked.' });
};

const digest = (value) => createHash('sha256').update(String(value ?? '')).digest();

// In production the API sits behind the Cloudflare Pages proxy (functions/api). The proxy adds a
// shared secret and the visitor's IP; requests without the secret (someone hitting the origin
// directly) are refused, and the proxy-reported IP is what rate limits key on.
export const proxyGuard = (secret) => {
  const expected = digest(secret);
  return (req, res, next) => {
    if (req.path === '/healthz') return res.type('text').send('ok');
    if (!timingSafeEqual(digest(req.headers['x-proxy-secret']), expected)) return res.status(404).type('text').send('Not found');
    const clientIp = String(req.headers['x-client-ip'] ?? '').trim();
    if (clientIp) Object.defineProperty(req, 'ip', { value: clientIp, configurable: true });
    return next();
  };
};

export const createApp = ({ db, fetcher, queue, media, config }) => {
  const app = express();
  app.disable('x-powered-by');
  if (config.isProd) app.set('trust proxy', 1);
  if (config.proxySecret) app.use(proxyGuard(config.proxySecret));
  app.use(compression({ filter: (req, res) => !String(res.getHeader('Content-Type') ?? '').includes('text/event-stream') && compression.filter(req, res) }));
  app.use(securityHeaders(config.isProd));

  const limiters = {
    auth: createRateLimiter({ windowMs: 10 * 60 * 1000, max: config.authLimit ?? 20 }),
    jobs: createRateLimiter({ windowMs: 60 * 60 * 1000, max: config.jobLimit ?? 40 }),
    api: createRateLimiter({ windowMs: 60 * 1000, max: config.apiLimit ?? 240 }),
    media: createRateLimiter({ windowMs: 60 * 60 * 1000, max: config.mediaLimit ?? 150 })
  };
  app.locals.limiters = limiters;

  const json = express.json({ limit: '10kb' });
  const ownParser = (req) => req.path === '/billing/webhook' || (req.method === 'POST' && /^\/jobs\/[^/]+\/clips\/\d+\/exports$/.test(req.path));
  app.use('/api', (req, res, next) => (ownParser(req) ? next() : json(req, res, next)));
  app.use('/api', (err, _req, res, next) => (err ? res.status(400).json({ error: 'Invalid request body.' }) : next()));
  app.use('/api', limiters.api.middleware((req) => `api:${req.ip}`));
  app.use('/api', sameOrigin(config));
  app.use('/api', (req, _res, next) => {
    findSessionUser(db, parseCookies(req.headers.cookie)[SESSION_COOKIE])
      .then((user) => {
        req.user = user;
        next();
      })
      .catch(next);
  });
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', (_req, res) => res.json({ ok: true, queue: queue.stats() }));
  app.get('/api/me', (req, res) => res.json({ user: toMe(req.user) }));
  const demo = existsSync(DEMO_FILE) ? JSON.parse(readFileSync(DEMO_FILE, 'utf8')) : null;
  app.locals.demo = demo;
  app.get('/api/demo', (_req, res) => (demo ? res.set('Cache-Control', 'public, no-cache').json(demo) : res.status(404).json({ error: 'No demo.' })));
  app.use('/api/auth', authRoutes({ db, config, limiter: limiters.auth }));
  app.use('/api/demo/clips', demoClipRoutes({ demo, media }));
  app.use('/api/jobs/:id/clips', clipRoutes({ db, fetcher, media, limiter: limiters.media }));
  app.use('/api/jobs', jobRoutes({ db, queue, limiter: limiters.jobs }));
  app.use('/api/exports', exportRoutes({ media }));
  app.use('/api/billing', billingRoutes({ db, config }));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

  if (config.webDist && existsSync(config.webDist)) {
    app.use(
      express.static(config.webDist, {
        index: false,
        setHeaders: (res, path) =>
          res.set('Cache-Control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=300')
      })
    );
    const indexFile = join(config.webDist, 'index.html');
    let cachedIndex = { mtimeMs: 0, html: '' };
    const readIndex = () => {
      const { mtimeMs } = statSync(indexFile);
      if (mtimeMs !== cachedIndex.mtimeMs) cachedIndex = { mtimeMs, html: readFileSync(indexFile, 'utf8') };
      return cachedIndex.html;
    };
    app.get('*', (_req, res) => res.set('Cache-Control', 'no-cache').type('html').send(readIndex()));
  }

  app.use((err, _req, res, _next) => {
    if (res.headersSent) return res.destroy();
    return res.status(500).json({ error: 'Something went wrong.' });
  });

  return app;
};
