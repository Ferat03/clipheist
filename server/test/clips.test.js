import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { ORIGIN, buy, createFakeFetcher, createTestApp, runJob, signedUp } from './helpers.js';

const fakePng = (width, height) => {
  const buffer = Buffer.alloc(40);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write('IHDR', 12);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer.toString('base64');
};

const captions = (overrides = {}) => ({
  y: 1300,
  images: [fakePng(1080, 400), fakePng(1080, 400)],
  timeline: [
    [0, 0],
    [1, 1.5],
    [0, 3]
  ],
  ...overrides
});

const waitFor = async (check, tries = 100) => {
  for (let i = 0; i < tries; i += 1) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timed out');
};

const paidJob = async (ctx) => {
  const agent = await signedUp(ctx);
  await buy(agent, 'starter');
  const created = await runJob(ctx, agent);
  return { agent, jobId: created.body.job.id };
};

const trialJob = async (ctx) => {
  const agent = await signedUp(ctx);
  const created = await runJob(ctx, agent);
  return { agent, jobId: created.body.job.id };
};

const exportOf = (agent, jobId, body = {}, rank = 1) =>
  agent.post(`/api/jobs/${jobId}/clips/${rank}/exports`).set('Origin', ORIGIN).send({ format: 'vertical', layout: 'fill', ...body });

const finished = async (agent, exportId) =>
  waitFor(async () => {
    const res = await agent.get(`/api/exports/${exportId}`);
    return res.body.export?.state !== 'working' ? res.body.export : null;
  });

describe('clip detail', () => {
  it('returns the clip with words and the visible ranks', async () => {
    const ctx = await createTestApp();
    const { agent, jobId } = await paidJob(ctx);
    const res = await agent.get(`/api/jobs/${jobId}/clips/1`).expect(200);
    expect(res.body.clip.rank).toBe(1);
    expect(Array.isArray(res.body.clip.words)).toBe(true);
    expect(res.body.ranks[0]).toBe(1);
    expect(res.body.isTrial).toBe(false);
    expect(res.body.video.title).toBe('GTA heist gone wrong');
  });

  it('job views do not ship words to the list', async () => {
    const ctx = await createTestApp();
    const { agent, jobId } = await paidJob(ctx);
    const { job } = (await agent.get(`/api/jobs/${jobId}`)).body;
    expect(job.clips.every((clip) => clip.words === undefined)).toBe(true);
    expect(job.clips.every((clip) => clip.hasWords !== undefined)).toBe(true);
  });

  it('fetches words lazily for clips analyzed before words existed', async () => {
    const ctx = await createTestApp({
      fetcher: createFakeFetcher({
        captions: JSON.stringify({ events: [{ tStartMs: 0, segs: [{ utf8: 'hello' }, { utf8: ' world', tOffsetMs: 400 }] }] })
      })
    });
    const { agent, jobId } = await paidJob(ctx);
    const row = (await ctx.db.get('SELECT result_json FROM jobs WHERE id = ?', [jobId]));
    const result = JSON.parse(row.result_json);
    result.clips = result.clips.map(({ words, ...clip }, index) => (index === 0 ? { ...clip, start: 0, end: 20 } : clip));
    await ctx.db.run('UPDATE jobs SET result_json = ? WHERE id = ?', [JSON.stringify(result), jobId]);
    const res = await agent.get(`/api/jobs/${jobId}/clips/${result.clips[0].rank}`).expect(200);
    expect(res.body.clip.words.map((word) => word[2])).toEqual(['hello', 'world']);
    const saved = JSON.parse((await ctx.db.get('SELECT result_json FROM jobs WHERE id = ?', [jobId])).result_json);
    expect(saved.clips[0].words).toHaveLength(2);
  });

  it('re-fits old clips so they end after the sentence, once', async () => {
    const sentence = 'Before the real competition begins Serena will look at his serve and study it closely.'.split(' ');
    const captions = JSON.stringify({ events: [{ tStartMs: 10000, segs: sentence.map((utf8, i) => ({ utf8: i ? ` ${utf8}` : utf8, tOffsetMs: i * 400 })) }] });
    const fetcher = createFakeFetcher({ captions });
    const ctx = await createTestApp({ fetcher });
    const { agent, jobId } = await paidJob(ctx);
    const row = (await ctx.db.get('SELECT result_json FROM jobs WHERE id = ?', [jobId]));
    const result = JSON.parse(row.result_json);
    result.clips = result.clips.map(({ words, ...clip }, index) => (index === 0 ? { ...clip, start: 5, end: 13.2, peak: 9 } : clip));
    await ctx.db.run('UPDATE jobs SET result_json = ? WHERE id = ?', [JSON.stringify(result), jobId]);
    const before = fetcher.calls.captions;
    const res = await agent.get(`/api/jobs/${jobId}/clips/${result.clips[0].rank}`).expect(200);
    expect(res.body.clip.words.at(-1)[2]).toBe('closely.');
    expect(res.body.clip.end).toBeGreaterThan(15);
    await agent.get(`/api/jobs/${jobId}/clips/${result.clips[0].rank}`).expect(200);
    expect(fetcher.calls.captions - before).toBe(1);
  });

  it('locks trial clips past the free ones', async () => {
    const ctx = await createTestApp();
    const { agent, jobId } = await trialJob(ctx);
    const { job } = (await agent.get(`/api/jobs/${jobId}`)).body;
    const locked = job.clips.find((clip) => clip.locked);
    if (!locked) return;
    const res = await agent.get(`/api/jobs/${jobId}/clips/${locked.rank}`).expect(402);
    expect(res.body.code).toBe('upgrade');
  });

  it('is private to the owner', async () => {
    const ctx = await createTestApp();
    const { jobId } = await paidJob(ctx);
    const mallory = await signedUp(ctx);
    await mallory.get(`/api/jobs/${jobId}/clips/1`).expect(404);
    await request(ctx.app).get(`/api/jobs/${jobId}/clips/1`).expect(401);
  });

  it('404s unknown clips and unfinished jobs', async () => {
    const ctx = await createTestApp();
    const { agent, jobId } = await paidJob(ctx);
    await agent.get(`/api/jobs/${jobId}/clips/999`).expect(404);
    await agent.get('/api/jobs/nope/clips/1').expect(404);
  });
});

describe('previews', () => {
  it('prepares the footage once and then serves it', async () => {
    const ctx = await createTestApp({ fetcher: createFakeFetcher({ sourceDelay: 20 }) });
    const { agent, jobId } = await trialJob(ctx);
    const first = await agent.get(`/api/jobs/${jobId}/clips/1/preview`).expect(200);
    expect(first.body.state).toBe('working');
    expect(first.body.percent).toBeGreaterThanOrEqual(0);
    await agent.get(`/api/jobs/${jobId}/clips/1/preview.mp4`).expect(409);
    await waitFor(async () => (await agent.get(`/api/jobs/${jobId}/clips/1/preview`)).body.state === 'ready');
    const video = await agent.get(`/api/jobs/${jobId}/clips/1/preview.mp4`).expect(200);
    expect(video.headers['content-type']).toBe('video/mp4');
    expect(video.headers['cache-control']).toBe('private, max-age=900');
    expect(ctx.fetcher.calls.download).toBe(1);
  });

  it('supports range requests for seeking', async () => {
    const ctx = await createTestApp();
    const { agent, jobId } = await trialJob(ctx);
    await agent.get(`/api/jobs/${jobId}/clips/1/preview`);
    await waitFor(async () => (await agent.get(`/api/jobs/${jobId}/clips/1/preview`)).body.state === 'ready');
    const part = await agent.get(`/api/jobs/${jobId}/clips/1/preview.mp4`).set('Range', 'bytes=0-3').expect(206);
    expect(part.headers['content-range']).toMatch(/^bytes 0-3\//);
  });

  it('reports failures and retries only when asked', async () => {
    const fetcher = createFakeFetcher({ downloadError: true });
    const ctx = await createTestApp({ fetcher });
    const { agent, jobId } = await trialJob(ctx);
    await agent.get(`/api/jobs/${jobId}/clips/1/preview`);
    const failed = await waitFor(async () => {
      const res = await agent.get(`/api/jobs/${jobId}/clips/1/preview`);
      return res.body.state === 'failed' ? res : null;
    });
    expect(failed.body.error).toMatch(/Try again/);
    await agent.get(`/api/jobs/${jobId}/clips/1/preview.mp4`).expect(409);
    expect(fetcher.calls.download).toBe(1);
    const retried = await agent.get(`/api/jobs/${jobId}/clips/1/preview?retry=1`);
    expect(retried.body.state).toBe('working');
    expect(fetcher.calls.download).toBe(2);
  });

  it('works for free-run clips that are visible', async () => {
    const ctx = await createTestApp();
    const { agent, jobId } = await trialJob(ctx);
    await agent.get(`/api/jobs/${jobId}/clips/1/preview`).expect(200);
  });
});

describe('exports', () => {
  it('renders a plain vertical clip and downloads it with a clear name', async () => {
    const ctx = await createTestApp();
    const { agent, jobId } = await paidJob(ctx);
    const started = await exportOf(agent, jobId).expect(202);
    expect(started.body.export.state).toBe('working');
    const done = await finished(agent, started.body.export.id);
    expect(done).toMatchObject({ state: 'ready', percent: 100 });
    const file = await agent.get(`/api/exports/${done.id}/file`).expect(200);
    expect(file.headers['content-disposition']).toMatch(/attachment; filename=".+-9x16\.mp4"/);
    expect(ctx.fetcher.calls.lastRender.overlay).toBeNull();
  });

  it('burns captions in when frames are sent', async () => {
    const ctx = await createTestApp();
    const { agent, jobId } = await paidJob(ctx);
    const started = await exportOf(agent, jobId, { captions: captions() }).expect(202);
    const done = await finished(agent, started.body.export.id);
    expect(done.state).toBe('ready');
    expect(done.name).toMatch(/-9x16-captions\.mp4$/);
    expect(ctx.fetcher.calls.lastRender.overlay).toMatchObject({ y: 1300 });
  });

  it('exports the original 16:9', async () => {
    const ctx = await createTestApp();
    const { agent, jobId } = await paidJob(ctx);
    const started = await exportOf(agent, jobId, { format: 'wide' }).expect(202);
    const done = await finished(agent, started.body.export.id);
    expect(done.name).toMatch(/-16x9\.mp4$/);
  });

  it('reuses the footage cached by the preview', async () => {
    const ctx = await createTestApp();
    const { agent, jobId } = await paidJob(ctx);
    await agent.get(`/api/jobs/${jobId}/clips/1/preview`);
    await waitFor(async () => (await agent.get(`/api/jobs/${jobId}/clips/1/preview`)).body.state === 'ready');
    const done = await finished(agent, (await exportOf(agent, jobId).expect(202)).body.export.id);
    expect(done.state).toBe('ready');
    expect(ctx.fetcher.calls.download).toBe(1);
  });

  it('needs a plan', async () => {
    const ctx = await createTestApp();
    const { agent, jobId } = await trialJob(ctx);
    const res = await exportOf(agent, jobId).expect(402);
    expect(res.body.code).toBe('upgrade');
  });

  it.each([
    [{ format: 'square' }, /9:16/],
    [{ layout: 'zoom' }, /fill or fit/],
    [{ captions: 'nope' }, /malformed/],
    [{ captions: captions({ images: [] }) }, /malformed/],
    [{ captions: captions({ images: ['aGVsbG8='] }) }, /valid image/],
    [{ captions: captions({ images: [fakePng(720, 400)] }) }, /valid image/],
    [{ captions: captions({ images: [fakePng(1080, 400), fakePng(1080, 300)] }) }, /match/],
    [{ captions: captions({ y: 1700 }) }, /out of frame/],
    [{ captions: captions({ y: -1 }) }, /out of frame/],
    [{ captions: captions({ timeline: [[5, 0]] }) }, /timing/],
    [{ captions: captions({ timeline: [[0, 1]] }) }, /timing/],
    [{ captions: captions({ timeline: [[0, 0], [1, 3], [0, 2]] }) }, /timing/],
    [{ captions: captions({ timeline: [[0, 0], [1, 9999]] }) }, /timing/],
    [{ captions: captions({ timeline: [[0, 0], 'x'] }) }, /timing/]
  ])('rejects bad input %#', async (body, message) => {
    const ctx = await createTestApp();
    const { agent, jobId } = await paidJob(ctx);
    const res = await exportOf(agent, jobId, body).expect(400);
    expect(res.body.error).toMatch(message);
  });

  it('accepts caption payloads far larger than the normal body limit', async () => {
    const ctx = await createTestApp();
    const { agent, jobId } = await paidJob(ctx);
    const big = Buffer.concat([Buffer.from(fakePng(1080, 400), 'base64'), Buffer.alloc(200 * 1024)]).toString('base64');
    await exportOf(agent, jobId, { captions: captions({ images: [big, big] }) }).expect(202);
  });

  it('keeps downloads private', async () => {
    const ctx = await createTestApp();
    const { agent, jobId } = await paidJob(ctx);
    const started = await exportOf(agent, jobId).expect(202);
    await finished(agent, started.body.export.id);
    const mallory = await signedUp(ctx);
    await mallory.get(`/api/exports/${started.body.export.id}`).expect(404);
    await mallory.get(`/api/exports/${started.body.export.id}/file`).expect(404);
    await request(ctx.app).get(`/api/exports/${started.body.export.id}`).expect(401);
  });

  it('reports a failed render without crashing', async () => {
    const ctx = await createTestApp({ fetcher: createFakeFetcher({ renderError: true }) });
    const { agent, jobId } = await paidJob(ctx);
    const done = await finished(agent, (await exportOf(agent, jobId).expect(202)).body.export.id);
    expect(done.state).toBe('failed');
    expect(done.error).toMatch(/try again/);
    await agent.get(`/api/exports/${done.id}/file`).expect(404);
  });

  it('limits how many run at once per user', async () => {
    const ctx = await createTestApp({ fetcher: createFakeFetcher({ sourceDelay: 200 }) });
    const { agent, jobId } = await paidJob(ctx);
    for (let i = 0; i < 3; i += 1) await exportOf(agent, jobId).expect(202);
    await exportOf(agent, jobId).expect(429);
  });

  it('unknown exports are 404', async () => {
    const ctx = await createTestApp();
    const agent = await signedUp(ctx);
    await agent.get('/api/exports/nope').expect(404);
  });

  it('blocks cross-site export requests', async () => {
    const ctx = await createTestApp();
    const { agent, jobId } = await paidJob(ctx);
    await agent.post(`/api/jobs/${jobId}/clips/1/exports`).set('Origin', 'https://evil.example').send({}).expect(403);
  });
});

describe('demo previews', () => {
  it('serves previews only for the showcased clips', async () => {
    const ctx = await createTestApp();
    const demo = (await request(ctx.app).get('/api/demo')).body;
    if (!demo?.clips) return;
    const first = await request(ctx.app).get(`/api/demo/clips/${demo.clips[0].rank}/preview`).expect(200);
    expect(['working', 'ready']).toContain(first.body.state);
    await request(ctx.app).get('/api/demo/clips/99/preview').expect(404);
  });
});
