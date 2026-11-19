import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApp } from './app.js';
import { youtubeFetcher } from './engine/fetcher.js';
import { purgeExpiredSessions } from './lib/auth.js';
import { openDb, postgresFromEnv } from './lib/db.js';
import { createMedia } from './lib/media.js';
import { createQueue } from './lib/queue.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const isProd = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT) || 8787;
const dbFile = process.env.DATABASE_FILE || join(root, 'data', 'clipheist.db');
mkdirSync(dirname(dbFile), { recursive: true });

const config = {
  isProd,
  appOrigin: process.env.APP_ORIGIN || (isProd ? `http://localhost:${port}` : 'http://localhost:5173'),
  stripeKey: process.env.STRIPE_SECRET_KEY || '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  stripePortalConfig: process.env.STRIPE_PORTAL_CONFIG || '',
  google: { clientId: process.env.GOOGLE_CLIENT_ID || '', clientSecret: process.env.GOOGLE_CLIENT_SECRET || '' },
  proxySecret: process.env.PROXY_SECRET || '',
  devCheckout: !isProd || process.env.ALLOW_TEST_CHECKOUT === '1',
  webDist: join(root, 'web', 'dist')
};

const db = openDb({ postgres: postgresFromEnv(), file: dbFile });
const media = createMedia({ fetcher: youtubeFetcher, dir: process.env.MEDIA_DIR || join(root, 'data', 'media'), concurrency: Number(process.env.MEDIA_WORKERS) || 2 });
const WARM_CLIPS = 3;
const queue = createQueue({
  db,
  fetcher: youtubeFetcher,
  concurrency: Number(process.env.WORKERS) || 3,
  onDone: (job, result) => media.warm((result?.clips ?? []).slice(0, WARM_CLIPS).map((clip) => ({ videoId: job.videoId, start: clip.start, end: clip.end })))
});
const recovered = await queue.recover();
const purgeSessions = () => purgeExpiredSessions(db).catch(() => 0);
purgeSessions();
setInterval(purgeSessions, 6 * 60 * 60 * 1000).unref();
const app = createApp({ db, fetcher: youtubeFetcher, queue, media, config });

const demo = app.locals.demo;
if (demo?.clips) media.warm(demo.clips.slice(0, 4).map((clip) => ({ videoId: demo.video.id, start: clip.start, end: clip.end })), { pinned: true });

const server = app.listen(port, () => {
  console.info(`ClipHeist API on http://localhost:${port} (${db.kind})${recovered ? ` (resumed ${recovered} jobs)` : ''}`);
});

const shutdown = () => {
  server.close(() => {
    Promise.resolve(db.close()).finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
