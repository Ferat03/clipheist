import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach } from 'vitest';

import { createApp } from '../src/app.js';
import { FetchError } from '../src/engine/fetcher.js';
import { createMedia } from '../src/lib/media.js';
import { createQueue } from '../src/lib/queue.js';

import { openTestDb } from './db.js';

export const VIDEO_ID = 'dQw4w9WgXcQ';
export const VIDEO_URL = `https://www.youtube.com/watch?v=${VIDEO_ID}`;

export const heatmapWithSpikes = (duration, spikes) => {
  const step = duration / 100;
  return Array.from({ length: 100 }, (_, i) => ({
    start_time: i * step,
    end_time: (i + 1) * step,
    value: spikes.includes(i) ? 1 : 0.08 + (i % 5) * 0.01
  }));
};

export const createFakeFetcher = (overrides = {}) => {
  const calls = { metadata: 0, captions: 0, chat: 0, download: 0 };
  const fetcher = {
    calls,
    getMetadata: async (videoId) => {
      calls.metadata += 1;
      if (overrides.metadataError) throw new FetchError(overrides.metadataError, 'fail');
      if (overrides.delay) await new Promise((resolve) => setTimeout(resolve, overrides.delay));
      return {
        id: videoId,
        title: 'GTA heist gone wrong',
        channel: 'Test Channel',
        duration: overrides.duration ?? 3600,
        thumbnail: null,
        liveStatus: overrides.liveStatus ?? 'was_live',
        heatmap: overrides.heatmap ?? heatmapWithSpikes(overrides.duration ?? 3600, [20, 55, 80]),
        chapters: [],
        hasChat: true
      };
    },
    getCaptions: async () => {
      calls.captions += 1;
      if (overrides.captions !== undefined) return overrides.captions;
      return JSON.stringify({ events: [{ tStartMs: 1980 * 1000, segs: [{ utf8: 'no way we got wasted' }] }] });
    },
    getChat: async () => {
      calls.chat += 1;
      return null;
    },
    fetchSource: async ({ output }) => {
      calls.download += 1;
      if (overrides.sourceDelay) await new Promise((resolve) => setTimeout(resolve, overrides.sourceDelay));
      if (overrides.downloadError) throw new FetchError('failed', 'nope');
      writeFileSync(output, 'fake-source-bytes');
      return output;
    },
    renderClip: async ({ output, overlay, onProgress }) => {
      calls.render = (calls.render ?? 0) + 1;
      calls.lastRender = { overlay };
      if (overrides.renderError) throw new FetchError('failed', 'nope');
      onProgress?.(0.5);
      writeFileSync(output, 'fake-mp4-bytes');
      return output;
    }
  };
  return fetcher;
};

const openContexts = [];

afterEach(async () => {
  const contexts = openContexts.splice(0);
  for (const ctx of contexts) {
    await ctx.queue.idle();
    await ctx.db.close();
  }
});

export const createTestApp = async ({ fetcher = createFakeFetcher(), config = {} } = {}) => {
  const db = await openTestDb();
  const queue = createQueue({ db, fetcher, concurrency: 2 });
  const media = createMedia({ fetcher, dir: mkdtempSync(join(tmpdir(), 'ch-media-')) });
  const app = createApp({
    db,
    fetcher,
    queue,
    media,
    config: { isProd: false, appOrigin: 'http://localhost:5173', devCheckout: true, stripeKey: '', stripeWebhookSecret: 'whsec_test', authLimit: 1000, jobLimit: 1000, apiLimit: 100000, mediaLimit: 100000, ...config }
  });
  const ctx = { app, db, queue, fetcher, media };
  openContexts.push(ctx);
  return ctx;
};

export const ORIGIN = 'http://localhost:5173';

export const signedUp = async (ctx, email = `user${Math.random().toString(36).slice(2)}@test.dev`) => {
  const { default: request } = await import('supertest');
  const agent = request.agent(ctx.app);
  await agent.post('/api/auth/signup').set('Origin', ORIGIN).send({ email, password: 'password123' }).expect(201);
  return agent;
};

export const runJob = async (ctx, agent, url = VIDEO_URL) => {
  const created = await agent.post('/api/jobs').set('Origin', ORIGIN).send({ url });
  await ctx.queue.idle();
  return created;
};

export const buy = async (agent, plan) => {
  const checkout = await agent.post('/api/billing/checkout').set('Origin', ORIGIN).send({ plan }).expect(200);
  const id = new URL(checkout.body.url, ORIGIN).searchParams.get('id');
  await agent.post('/api/billing/test-complete').set('Origin', ORIGIN).send({ id }).expect(200);
};
