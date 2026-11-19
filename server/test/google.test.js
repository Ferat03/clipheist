import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { readOAuthCookie, safeNext } from '../src/lib/google.js';
import { createTestApp, ORIGIN } from './helpers.js';

const CLIENT_ID = 'client-123.apps.googleusercontent.com';

const idToken = (claims) =>
  ['e30', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'sig'].join('.');

const fakeGoogle = (claims = {}, { ok = true } = {}) => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, body: new URLSearchParams(init.body) });
    const payload = { iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, sub: 'g-1', email: 'Gamer@Gmail.com', email_verified: true, ...claims };
    return new Response(JSON.stringify(ok ? { id_token: idToken(payload) } : { error: 'invalid_grant' }), { status: ok ? 200 : 400 });
  };
  return { fetch, calls };
};

const setup = async (google) => createTestApp({ config: { google: { clientId: CLIENT_ID, clientSecret: 'secret', fetch: google.fetch } } });

const cookieValue = (res, name) =>
  (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

const signInWithGoogle = async (ctx, next = '/app') => {
  const agent = request.agent(ctx.app);
  const start = await agent.get(`/api/auth/google?next=${encodeURIComponent(next)}`).expect(302);
  const state = new URL(start.headers.location).searchParams.get('state');
  const callback = await agent.get(`/api/auth/google/callback?code=abc&state=${state}`).expect(302);
  return { agent, start, callback };
};

describe('google sign-in', () => {
  it('reports whether Google is configured', async () => {
    const off = await createTestApp();
    expect((await request(off.app).get('/api/auth/providers')).body).toEqual({ google: false });
    await request(off.app).get('/api/auth/google').expect(404);
    const on = await setup(fakeGoogle());
    expect((await request(on.app).get('/api/auth/providers')).body).toEqual({ google: true });
  });

  it('redirects to Google with PKCE and a state cookie', async () => {
    const ctx = await setup(fakeGoogle());
    const res = await request(ctx.app).get('/api/auth/google?next=%2Fpricing').expect(302);
    const url = new URL(res.headers.location);
    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/google/callback`);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const saved = readOAuthCookie(cookieValue(res, 'ch_oauth'));
    expect(saved.state).toBe(url.searchParams.get('state'));
    expect(saved.next).toBe('/pricing');
    expect(res.headers['set-cookie'].join()).toMatch(/ch_oauth=[^;]+;.*HttpOnly/);
  });

  it('creates an account, signs in and remembers Google as the last method', async () => {
    const google = fakeGoogle();
    const ctx = await setup(google);
    const { agent, callback } = await signInWithGoogle(ctx, '/signup?url=x');
    expect(callback.headers.location).toBe('/signup?url=x');
    expect(cookieValue(callback, 'ch_last_login')).toBe('google');
    expect(google.calls[0].body.get('code_verifier')).toBeTruthy();
    const me = await agent.get('/api/me');
    expect(me.body.user.email).toBe('gamer@gmail.com');
    expect(me.body.user.access.plan).toBe('trial');
  });

  it('signs the same Google account into the same user again', async () => {
    const ctx = await setup(fakeGoogle());
    await signInWithGoogle(ctx);
    await signInWithGoogle(ctx);
    expect((await ctx.db.get('SELECT COUNT(*) AS n FROM users')).n).toBe(1);
  });

  it('links Google to an existing email account with the same address', async () => {
    const ctx = await setup(fakeGoogle());
    await request(ctx.app).post('/api/auth/signup').set('Origin', ORIGIN).send({ email: 'gamer@gmail.com', password: 'password123' }).expect(201);
    const { agent } = await signInWithGoogle(ctx);
    expect((await agent.get('/api/me')).body.user.email).toBe('gamer@gmail.com');
    const users = await ctx.db.all('SELECT google_sub FROM users');
    expect(users).toEqual([{ google_sub: 'g-1' }]);
    await request(ctx.app).post('/api/auth/login').set('Origin', ORIGIN).send({ email: 'gamer@gmail.com', password: 'password123' }).expect(200);
  });

  it('tells Google-only users to use Google instead of a password', async () => {
    const ctx = await setup(fakeGoogle());
    await signInWithGoogle(ctx);
    const res = await request(ctx.app).post('/api/auth/login').set('Origin', ORIGIN).send({ email: 'gamer@gmail.com', password: '' }).expect(401);
    expect(res.body.code).toBe('use_google');
    await request(ctx.app).post('/api/auth/signup').set('Origin', ORIGIN).send({ email: 'gamer@gmail.com', password: 'password123' }).expect(409);
  });

  it('remembers email as the last method after a password login', async () => {
    const ctx = await createTestApp();
    const res = await request(ctx.app).post('/api/auth/signup').set('Origin', ORIGIN).send({ email: 'e@mail.dev', password: 'password123' }).expect(201);
    expect(cookieValue(res, 'ch_last_login')).toBe('email');
    expect(cookieValue(res, 'ch_session')).toBeTruthy();
  });

  it('rejects a callback whose state does not match', async () => {
    const ctx = await setup(fakeGoogle());
    const agent = request.agent(ctx.app);
    await agent.get('/api/auth/google').expect(302);
    const res = await agent.get('/api/auth/google/callback?code=abc&state=forged').expect(302);
    expect(res.headers.location).toBe('/login?error=google');
    expect((await agent.get('/api/me')).body.user).toBeNull();
  });

  it('rejects a callback without the state cookie', async () => {
    const ctx = await setup(fakeGoogle());
    const res = await request(ctx.app).get('/api/auth/google/callback?code=abc&state=x').expect(302);
    expect(res.headers.location).toBe('/login?error=google');
  });

  it.each([
    ['another audience', { aud: 'someone-else' }],
    ['another issuer', { iss: 'https://evil.example' }],
    ['an expired token', { exp: 1 }],
    ['an unverified email', { email_verified: false }],
    ['no subject', { sub: '' }]
  ])('rejects %s', async (_name, claims) => {
    const ctx = await setup(fakeGoogle(claims));
    const { agent, callback } = await signInWithGoogle(ctx);
    expect(callback.headers.location).toBe('/login?error=google');
    expect((await agent.get('/api/me')).body.user).toBeNull();
  });

  it('fails cleanly when Google refuses the code', async () => {
    const ctx = await setup(fakeGoogle({}, { ok: false }));
    const { callback } = await signInWithGoogle(ctx);
    expect(callback.headers.location).toBe('/login?error=google');
  });

  it.each([
    ['/app', '/app'],
    ['/signup?url=x', '/signup?url=x'],
    ['//evil.com', '/app'],
    ['/\\evil.com', '/app'],
    ['https://evil.com', '/app'],
    [undefined, '/app']
  ])('only follows local next paths (%s)', (input, expected) => expect(safeNext(input)).toBe(expected));
});

describe('proxy guard', () => {
  const SECRET = 's3cret-value';
  it('refuses requests that skip the proxy', async () => {
    const ctx = await createTestApp({ config: { proxySecret: SECRET } });
    await request(ctx.app).get('/api/me').expect(404);
    await request(ctx.app).get('/api/me').set('x-proxy-secret', 'wrong').expect(404);
    await request(ctx.app).get('/api/me').set('x-proxy-secret', SECRET).expect(200);
  });
  it('answers health checks without the secret', async () => {
    const ctx = await createTestApp({ config: { proxySecret: SECRET } });
    expect((await request(ctx.app).get('/healthz').expect(200)).text).toBe('ok');
  });
  it('rate limits by the visitor IP the proxy reports', async () => {
    const ctx = await createTestApp({ config: { proxySecret: SECRET, authLimit: 1 } });
    const login = (ip) => request(ctx.app).post('/api/auth/login').set('x-proxy-secret', SECRET).set('x-client-ip', ip).send({ email: 'a@b.co', password: 'x' });
    expect((await login('1.1.1.1')).status).toBe(401);
    expect((await login('1.1.1.1')).status).toBe(429);
    expect((await login('2.2.2.2')).status).toBe(401);
  });
});
