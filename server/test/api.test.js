import { createHmac } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { VIDEO_ID, VIDEO_URL, createFakeFetcher, createTestApp } from './helpers.js';

const ORIGIN = 'http://localhost:5173';

const signedUp = async (ctx, email = `user${Math.random().toString(36).slice(2)}@test.dev`) => {
  const agent = request.agent(ctx.app);
  await agent.post('/api/auth/signup').set('Origin', ORIGIN).send({ email, password: 'password123' }).expect(201);
  return agent;
};

const runJob = async (ctx, agent, url = VIDEO_URL) => {
  const created = await agent.post('/api/jobs').set('Origin', ORIGIN).send({ url });
  await ctx.queue.idle();
  return created;
};

const buy = async (agent, plan) => {
  const checkout = await agent.post('/api/billing/checkout').set('Origin', ORIGIN).send({ plan }).expect(200);
  const id = new URL(checkout.body.url, ORIGIN).searchParams.get('id');
  await agent.post('/api/billing/test-complete').set('Origin', ORIGIN).send({ id }).expect(200);
};

describe('public endpoints', () => {
  it('health reports the queue', async () => {
    const { app } = await createTestApp();
    const res = await request(app).get('/api/health').expect(200);
    expect(res.body).toEqual({ ok: true, queue: { active: 0, pending: 0 } });
  });

  it('plans are listed with the checkout mode', async () => {
    const { app } = await createTestApp();
    const res = await request(app).get('/api/billing/plans').expect(200);
    expect(res.body.plans).toHaveLength(3);
    expect(res.body.checkout).toBe('test');
  });

  it('me is null when logged out', async () => {
    const { app } = await createTestApp();
    expect((await request(app).get('/api/me').expect(200)).body).toEqual({ user: null });
  });

  it('sets security headers and no-store on the API', async () => {
    const { app } = await createTestApp();
    const res = await request(app).get('/api/me');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('unknown API routes are 404 JSON', async () => {
    const { app } = await createTestApp();
    expect((await request(app).get('/api/nope').expect(404)).body.error).toBeDefined();
  });

  it('rejects malformed JSON', async () => {
    const { app } = await createTestApp();
    await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{bad').expect(400);
  });

  it('rejects oversized bodies', async () => {
    const { app } = await createTestApp();
    await request(app).post('/api/auth/login').send({ email: 'a@b.co', password: 'x'.repeat(20000) }).expect(400);
  });

  it('blocks cross-site writes', async () => {
    const { app } = await createTestApp();
    await request(app).post('/api/auth/signup').set('Origin', 'https://evil.example').send({ email: 'a@b.co', password: 'password123' }).expect(403);
  });
});

describe('auth', () => {
  it('signs up, reads me, logs out', async () => {
    const ctx = await createTestApp();
    const agent = await signedUp(ctx, 'me@test.dev');
    const me = await agent.get('/api/me').expect(200);
    expect(me.body.user).toMatchObject({ email: 'me@test.dev', access: { plan: 'trial', canRun: true } });
    await agent.post('/api/auth/logout').set('Origin', ORIGIN).expect(204);
    expect((await agent.get('/api/me')).body.user).toBeNull();
  });

  it('sets an HttpOnly cookie on signup', async () => {
    const { app } = await createTestApp();
    const res = await request(app).post('/api/auth/signup').send({ email: 'c@test.dev', password: 'password123' }).expect(201);
    expect(res.headers['set-cookie'][0]).toMatch(/ch_session=.+; Path=\/; HttpOnly; SameSite=Lax/);
  });

  it('rejects duplicate emails regardless of case', async () => {
    const ctx = await createTestApp();
    await signedUp(ctx, 'dup@test.dev');
    await request(ctx.app).post('/api/auth/signup').send({ email: 'DUP@test.dev', password: 'password123' }).expect(409);
  });

  it.each([
    [{ email: 'bad', password: 'password123' }],
    [{ email: 'a@b.co', password: 'short' }],
    [{}],
    [{ email: ['a@b.co'], password: 'password123' }]
  ])('rejects invalid signup %j', async (body) => {
    const { app } = await createTestApp();
    await request(app).post('/api/auth/signup').send(body).expect(400);
  });

  it('logs in with the right password only', async () => {
    const ctx = await createTestApp();
    await signedUp(ctx, 'login@test.dev');
    await request(ctx.app).post('/api/auth/login').send({ email: 'login@test.dev', password: 'wrongpass1' }).expect(401);
    await request(ctx.app).post('/api/auth/login').send({ email: 'nobody@test.dev', password: 'password123' }).expect(401);
    const ok = await request(ctx.app).post('/api/auth/login').send({ email: ' LOGIN@test.dev ', password: 'password123' }).expect(200);
    expect(ok.body.user.email).toBe('login@test.dev');
  });

  it('rate limits repeated logins', async () => {
    const ctx = await createTestApp({ config: { authLimit: 3 } });
    for (let i = 0; i < 3; i += 1) await request(ctx.app).post('/api/auth/login').send({ email: 'x@test.dev', password: 'password123' }).expect(401);
    const blocked = await request(ctx.app).post('/api/auth/login').send({ email: 'x@test.dev', password: 'password123' }).expect(429);
    expect(blocked.headers['retry-after']).toBeDefined();
  });
});

describe('jobs', () => {
  it('requires login', async () => {
    const { app } = await createTestApp();
    await request(app).post('/api/jobs').send({ url: VIDEO_URL }).expect(401);
    await request(app).get('/api/jobs').expect(401);
  });

  it.each(['', 'https://vimeo.com/1', 'hello', 'https://www.youtube.com/@creator'])('rejects link %j', async (url) => {
    const ctx = await createTestApp();
    const agent = await signedUp(ctx);
    const res = await agent.post('/api/jobs').set('Origin', ORIGIN).send({ url }).expect(400);
    expect(res.body.error).toMatch(/YouTube/);
  });

  it('runs the trial and locks clips after the first three', async () => {
    const ctx = await createTestApp();
    const agent = await signedUp(ctx);
    const created = await runJob(ctx, agent);
    expect(created.status).toBe(202);
    const { job } = (await agent.get(`/api/jobs/${created.body.job.id}`).expect(200)).body;
    expect(job.status).toBe('done');
    expect(job.isTrial).toBe(true);
    expect(job.video.title).toBe('GTA heist gone wrong');
    const unlocked = job.clips.filter((clip) => !clip.locked);
    const locked = job.clips.filter((clip) => clip.locked);
    expect(unlocked).toHaveLength(3);
    expect(job.lockedCount).toBe(locked.length);
    for (const clip of locked) {
      expect(clip.start).toBeUndefined();
      expect(clip.end).toBeUndefined();
      expect(clip.title).toBeUndefined();
    }
  });

  it('asks to upgrade after the trial', async () => {
    const ctx = await createTestApp();
    const agent = await signedUp(ctx);
    await runJob(ctx, agent);
    const res = await agent.post('/api/jobs').set('Origin', ORIGIN).send({ url: 'https://youtu.be/aaaaaaaaaaa' }).expect(402);
    expect(res.body.code).toBe('upgrade');
  });

  it('does not double-charge a video that is already processing', async () => {
    const ctx = await createTestApp({ fetcher: createFakeFetcher({ delay: 50 }) });
    const agent = await signedUp(ctx);
    const first = await agent.post('/api/jobs').set('Origin', ORIGIN).send({ url: VIDEO_URL }).expect(202);
    const second = await agent.post('/api/jobs').set('Origin', ORIGIN).send({ url: `https://youtu.be/${VIDEO_ID}` }).expect(200);
    expect(second.body.job.id).toBe(first.body.job.id);
    await ctx.queue.idle();
  });

  it('refunds the trial when the video fails', async () => {
    const ctx = await createTestApp({ fetcher: createFakeFetcher({ metadataError: 'private' }) });
    const agent = await signedUp(ctx);
    const created = await runJob(ctx, agent);
    const { job } = (await agent.get(`/api/jobs/${created.body.job.id}`)).body;
    expect(job.status).toBe('failed');
    expect(job.error).toMatch(/private/);
    expect((await agent.get('/api/me')).body.user.access.plan).toBe('trial');
  });

  it('explains still-live streams', async () => {
    const ctx = await createTestApp({ fetcher: createFakeFetcher({ liveStatus: 'is_live' }) });
    const agent = await signedUp(ctx);
    const created = await runJob(ctx, agent);
    expect((await agent.get(`/api/jobs/${created.body.job.id}`)).body.job.error).toMatch(/still live/);
  });

  it('rejects videos over 12 hours', async () => {
    const ctx = await createTestApp({ fetcher: createFakeFetcher({ duration: 13 * 3600 }) });
    const agent = await signedUp(ctx);
    const created = await runJob(ctx, agent);
    expect((await agent.get(`/api/jobs/${created.body.job.id}`)).body.job.error).toMatch(/12 hours/);
  });

  it('lists only my jobs and hides other people’s', async () => {
    const ctx = await createTestApp();
    const alice = await signedUp(ctx);
    const bob = await signedUp(ctx);
    const created = await runJob(ctx, alice);
    expect((await alice.get('/api/jobs')).body.jobs).toHaveLength(1);
    expect((await bob.get('/api/jobs')).body.jobs).toHaveLength(0);
    await bob.get(`/api/jobs/${created.body.job.id}`).expect(404);
    await bob.get(`/api/jobs/${created.body.job.id}/events`).expect(404);
    await bob.delete(`/api/jobs/${created.body.job.id}`).set('Origin', ORIGIN).expect(404);
  });

  it('summaries do not include clip details', async () => {
    const ctx = await createTestApp();
    const agent = await signedUp(ctx);
    await runJob(ctx, agent);
    const [summary] = (await agent.get('/api/jobs')).body.jobs;
    expect(summary.clips).toBeUndefined();
    expect(summary.clipCount).toBeGreaterThan(0);
  });

  it('streams progress over server-sent events', async () => {
    const ctx = await createTestApp();
    const agent = await signedUp(ctx);
    const created = await runJob(ctx, agent);
    const res = await agent.get(`/api/jobs/${created.body.job.id}/events`).buffer(true).parse((stream, done) => {
      let text = '';
      stream.on('data', (chunk) => (text += chunk));
      stream.on('end', () => done(null, text));
    });
    expect(res.headers['content-type']).toContain('text/event-stream');
    const events = res.body.split('\n\n').filter((line) => line.startsWith('data:'));
    expect(JSON.parse(events.at(-1).slice(5)).status).toBe('done');
  });

  it('deletes finished jobs', async () => {
    const ctx = await createTestApp();
    const agent = await signedUp(ctx);
    const created = await runJob(ctx, agent);
    await agent.delete(`/api/jobs/${created.body.job.id}`).set('Origin', ORIGIN).expect(204);
    await agent.get(`/api/jobs/${created.body.job.id}`).expect(404);
  });

  it('reuses one analysis for everyone pasting the same video', async () => {
    const ctx = await createTestApp();
    for (let i = 0; i < 4; i += 1) await runJob(ctx, await signedUp(ctx));
    expect(ctx.fetcher.calls.metadata).toBe(1);
  });

  it('merges simultaneous analyses of the same video', async () => {
    const ctx = await createTestApp({ fetcher: createFakeFetcher({ delay: 30 }) });
    const agents = await Promise.all([signedUp(ctx), signedUp(ctx), signedUp(ctx)]);
    await Promise.all(agents.map((agent) => agent.post('/api/jobs').set('Origin', ORIGIN).send({ url: VIDEO_URL })));
    await ctx.queue.idle();
    expect(ctx.fetcher.calls.metadata).toBe(1);
  });
});

describe('billing', () => {
  it('checkout needs an account', async () => {
    const { app } = await createTestApp();
    await request(app).post('/api/billing/checkout').send({ plan: 'pro' }).expect(401);
  });

  it('rejects unknown plans', async () => {
    const ctx = await createTestApp();
    const agent = await signedUp(ctx);
    await agent.post('/api/billing/checkout').set('Origin', ORIGIN).send({ plan: 'gold' }).expect(400);
  });

  it('starter adds 10 videos and unlocks every clip', async () => {
    const ctx = await createTestApp();
    const agent = await signedUp(ctx);
    await runJob(ctx, agent);
    await buy(agent, 'starter');
    expect((await agent.get('/api/me')).body.user.access).toMatchObject({ plan: 'starter', remaining: 10 });
    const created = await runJob(ctx, agent, 'https://youtu.be/bbbbbbbbbbb');
    const { job } = (await agent.get(`/api/jobs/${created.body.job.id}`)).body;
    expect(job.isTrial).toBe(false);
    expect(job.lockedCount).toBe(0);
    expect((await agent.get('/api/me')).body.user.access.remaining).toBe(9);
  });

  it('a test checkout can only be completed once', async () => {
    const ctx = await createTestApp();
    const agent = await signedUp(ctx);
    const checkout = await agent.post('/api/billing/checkout').set('Origin', ORIGIN).send({ plan: 'starter' });
    const id = new URL(checkout.body.url, ORIGIN).searchParams.get('id');
    await agent.post('/api/billing/test-complete').set('Origin', ORIGIN).send({ id }).expect(200);
    await agent.post('/api/billing/test-complete').set('Origin', ORIGIN).send({ id }).expect(409);
  });

  it('cannot complete someone else’s checkout', async () => {
    const ctx = await createTestApp();
    const alice = await signedUp(ctx);
    const mallory = await signedUp(ctx);
    const checkout = await alice.post('/api/billing/checkout').set('Origin', ORIGIN).send({ plan: 'lifetime' });
    const id = new URL(checkout.body.url, ORIGIN).searchParams.get('id');
    await mallory.post('/api/billing/test-complete').set('Origin', ORIGIN).send({ id }).expect(404);
  });

  it('test checkout is off in production', async () => {
    const ctx = await createTestApp({ config: { devCheckout: false } });
    const agent = await signedUp(ctx);
    await agent.post('/api/billing/checkout').set('Origin', ORIGIN).send({ plan: 'pro' }).expect(503);
    await agent.post('/api/billing/test-complete').set('Origin', ORIGIN).send({ id: 'x' }).expect(404);
  });

  it('lifetime is unlimited and cannot be bought twice', async () => {
    const ctx = await createTestApp();
    const agent = await signedUp(ctx);
    await buy(agent, 'lifetime');
    for (const id of ['ccccccccccc', 'ddddddddddd', 'eeeeeeeeeee']) {
      expect((await runJob(ctx, agent, `https://youtu.be/${id}`)).status).toBe(202);
    }
    expect((await agent.get('/api/me')).body.user.access.plan).toBe('lifetime');
    await agent.post('/api/billing/checkout').set('Origin', ORIGIN).send({ plan: 'lifetime' }).expect(400);
  });

  it('pro gives 60 videos a month', async () => {
    const ctx = await createTestApp();
    const agent = await signedUp(ctx);
    await buy(agent, 'pro');
    expect((await agent.get('/api/me')).body.user.access).toMatchObject({ plan: 'pro', remaining: 60 });
  });

  describe('stripe webhook', () => {
    const sign = (body, secret = 'whsec_test') => {
      const t = Math.floor(Date.now() / 1000);
      return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
    };
    const completed = (userId, plan, id = 'cs_test_1') =>
      JSON.stringify({ type: 'checkout.session.completed', data: { object: { id, payment_status: 'paid', client_reference_id: String(userId), metadata: { plan }, customer: 'cus_1', subscription: 'sub_1' } } });

    it('grants the plan once even if Stripe retries', async () => {
      const ctx = await createTestApp();
      const agent = await signedUp(ctx, 'hook@test.dev');
      const userId = (await ctx.db.get("SELECT id FROM users WHERE email = 'hook@test.dev'")).id;
      const body = completed(userId, 'starter');
      for (let i = 0; i < 3; i += 1) {
        await request(ctx.app).post('/api/billing/webhook').set('Content-Type', 'application/json').set('Stripe-Signature', sign(body)).send(body).expect(200);
      }
      expect((await agent.get('/api/me')).body.user.access).toMatchObject({ plan: 'starter', remaining: 10 });
    });

    it('renews pro on the monthly invoice', async () => {
      const ctx = await createTestApp();
      const agent = await signedUp(ctx, 'renew@test.dev');
      const userId = (await ctx.db.get("SELECT id FROM users WHERE email = 'renew@test.dev'")).id;
      const first = completed(userId, 'pro', 'cs_pro');
      await request(ctx.app).post('/api/billing/webhook').set('Content-Type', 'application/json').set('Stripe-Signature', sign(first)).send(first).expect(200);
      const before = (await ctx.db.get('SELECT pro_until FROM users WHERE id = ?', [userId])).pro_until;
      const invoice = JSON.stringify({ type: 'invoice.paid', data: { object: { id: 'in_1', billing_reason: 'subscription_cycle', subscription: 'sub_1' } } });
      await request(ctx.app).post('/api/billing/webhook').set('Content-Type', 'application/json').set('Stripe-Signature', sign(invoice)).send(invoice).expect(200);
      expect((await ctx.db.get('SELECT pro_until FROM users WHERE id = ?', [userId])).pro_until).toBeGreaterThan(before);
      expect((await agent.get('/api/me')).body.user.access.plan).toBe('pro');
    });

    const post = (ctx, payload) => {
      const body = JSON.stringify(payload);
      return request(ctx.app).post('/api/billing/webhook').set('Content-Type', 'application/json').set('Stripe-Signature', sign(body)).send(body).expect(200);
    };
    const userIdOf = async (ctx, email) => (await ctx.db.get('SELECT id FROM users WHERE email = ?', [email])).id;

    it('waits for delayed payments to clear before granting', async () => {
      const ctx = await createTestApp();
      const agent = await signedUp(ctx, 'slow@test.dev');
      const object = { id: 'cs_slow', payment_status: 'unpaid', client_reference_id: String(await userIdOf(ctx, 'slow@test.dev')), metadata: { plan: 'lifetime' } };
      await post(ctx, { type: 'checkout.session.completed', data: { object } });
      expect((await agent.get('/api/me')).body.user.access.plan).toBe('trial');
      await post(ctx, { type: 'checkout.session.async_payment_succeeded', data: { object: { ...object, payment_status: 'paid' } } });
      expect((await agent.get('/api/me')).body.user.access.plan).toBe('lifetime');
    });

    it('renews pro from invoices in the newer Stripe format', async () => {
      const ctx = await createTestApp();
      await signedUp(ctx, 'newfmt@test.dev');
      const userId = await userIdOf(ctx, 'newfmt@test.dev');
      await post(ctx, JSON.parse(completed(userId, 'pro', 'cs_new')));
      const before = (await ctx.db.get('SELECT pro_until FROM users WHERE id = ?', [userId])).pro_until;
      await post(ctx, { type: 'invoice.paid', data: { object: { id: 'in_new', billing_reason: 'subscription_cycle', parent: { subscription_details: { subscription: 'sub_1' } } } } });
      expect((await ctx.db.get('SELECT pro_until FROM users WHERE id = ?', [userId])).pro_until).toBeGreaterThan(before);
    });

    it('lets a cancelled subscriber subscribe again but blocks a second live subscription', async () => {
      const ctx = await createTestApp({ config: { stripeKey: 'sk_test_x', devCheckout: false } });
      const agent = await signedUp(ctx, 'twice@test.dev');
      await post(ctx, JSON.parse(completed(await userIdOf(ctx, 'twice@test.dev'), 'pro', 'cs_twice')));
      const again = await agent.post('/api/billing/checkout').set('Origin', ORIGIN).send({ plan: 'pro' });
      expect(again.status).toBe(400);
      expect(again.body.error).toMatch(/already have Pro/);
      expect((await agent.get('/api/me')).body.user.canManageBilling).toBe(true);
      await post(ctx, { type: 'customer.subscription.deleted', data: { object: { id: 'sub_1' } } });
      expect((await ctx.db.get("SELECT stripe_subscription FROM users WHERE email = 'twice@test.dev'")).stripe_subscription).toBeNull();
      expect((await agent.get('/api/me')).body.user.access.plan).toBe('pro');
    });

    it('has no billing portal before the first payment', async () => {
      const ctx = await createTestApp({ config: { stripeKey: 'sk_test_x', devCheckout: false } });
      const agent = await signedUp(ctx);
      await agent.post('/api/billing/portal').set('Origin', ORIGIN).expect(404);
    });

    it('rejects unsigned events', async () => {
      const { app } = await createTestApp();
      const body = completed(1, 'lifetime');
      await request(app).post('/api/billing/webhook').set('Content-Type', 'application/json').set('Stripe-Signature', sign(body, 'wrong')).send(body).expect(400);
    });

    it('ignores events for unknown plans', async () => {
      const ctx = await createTestApp();
      const body = completed(1, 'gold');
      await request(ctx.app).post('/api/billing/webhook').set('Content-Type', 'application/json').set('Stripe-Signature', sign(body)).send(body).expect(200);
      expect((await ctx.db.get('SELECT COUNT(*) AS n FROM payments')).n).toBe(0);
    });
  });
});
