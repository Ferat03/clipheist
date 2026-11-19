import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createSession,
  deleteSession,
  findSessionUser,
  hashPassword,
  normalizeEmail,
  parseCookies,
  sessionCookie,
  validateCredentials,
  verifyPassword
} from '../src/lib/auth.js';
import { openTestDb } from './db.js';
import { createRateLimiter } from '../src/lib/rateLimit.js';
import { checkoutFields, verifyWebhook } from '../src/lib/stripe.js';
import { PLANS } from '../src/lib/plans.js';

describe('validateCredentials', () => {
  it.each([
    ['a@b.co', 'password1'],
    ['  Mixed@Case.COM ', 'longenough'],
    ['first.last+tag@sub.domain.io', 'x'.repeat(200)]
  ])('accepts %s', (email, password) => expect(validateCredentials({ email, password }).error).toBeUndefined());

  it.each([
    ['', 'password1', 'email'],
    ['nope', 'password1', 'email'],
    ['a@b', 'password1', 'email'],
    ['a b@c.com', 'password1', 'email'],
    [`${'a'.repeat(250)}@b.com`, 'password1', 'email'],
    ['a@b.co', 'short', 'password'],
    ['a@b.co', '', 'password'],
    ['a@b.co', 'x'.repeat(201), 'password']
  ])('rejects %s / %s', (email, password, field) => expect(validateCredentials({ email, password }).error).toMatch(new RegExp(field === 'email' ? 'email' : 'password', 'i')));

  it('normalizes the email', () => expect(validateCredentials({ email: ' A@B.CO ', password: 'password1' }).email).toBe('a@b.co'));
  it('normalizeEmail handles nullish', () => expect(normalizeEmail(undefined)).toBe(''));
});

describe('passwords', () => {
  it('verifies the right password', async () => {
    const hash = await hashPassword('correct horse');
    expect(await verifyPassword('correct horse', hash)).toBe(true);
  });
  it('rejects the wrong password', async () => {
    const hash = await hashPassword('correct horse');
    expect(await verifyPassword('wrong horse', hash)).toBe(false);
  });
  it('salts every hash', async () => expect(await hashPassword('same')).not.toBe(await hashPassword('same')));
  it.each([null, '', 'plain', 'scrypt$', 'bcrypt$aa$bb'])('rejects malformed stored hash %s', async (stored) => {
    expect(await verifyPassword('anything', stored)).toBe(false);
  });
});

describe('sessions', () => {
  let db;
  let userId;
  beforeEach(async () => {
    db = await openTestDb();
    userId = (await db.get("INSERT INTO users (email, pass_hash, created_at) VALUES ('a@b.co', 'h', 0) RETURNING id")).id;
  });
  afterEach(async () => {
    await db.close();
  });

  it('finds the user for a valid token', async () => {
    const { token } = await createSession(db, userId);
    expect((await findSessionUser(db, token))?.email).toBe('a@b.co');
  });
  it('stores only a hash of the token', async () => {
    const { token } = await createSession(db, userId);
    expect((await db.get('SELECT token_hash FROM sessions')).token_hash).not.toBe(token);
  });
  it('expires sessions', async () => {
    const { token } = await createSession(db, userId, 0);
    expect(await findSessionUser(db, token)).toBeNull();
  });
  it('deletes sessions', async () => {
    const { token } = await createSession(db, userId);
    await deleteSession(db, token);
    expect(await findSessionUser(db, token)).toBeNull();
  });
  it.each([null, '', 'nope', 'x'.repeat(500), 42])('ignores bad token %s', async (token) => expect(await findSessionUser(db, token)).toBeNull());
});

describe('cookies', () => {
  it('parses cookies', () => expect(parseCookies('a=1; ch_session=abc%3D; b')).toEqual({ a: '1', ch_session: 'abc=' }));
  it('survives malformed encoding', () => expect(parseCookies('a=%E0%A4%A')).toEqual({ a: '' }));
  it('handles a missing header', () => expect(parseCookies(undefined)).toEqual({}));
  it('builds a secure session cookie', () => {
    const cookie = sessionCookie('tok', { secure: true, expiresAt: 0 + 1000 });
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Secure');
  });
  it('builds a clearing cookie', () => expect(sessionCookie('', { secure: false, expiresAt: 0 })).toContain('Max-Age=0'));
});

describe('rate limiter', () => {
  it('blocks after the limit and recovers after the window', () => {
    const limiter = createRateLimiter({ windowMs: 1000, max: 2 });
    expect(limiter.take('k', 0).allowed).toBe(true);
    expect(limiter.take('k', 1).allowed).toBe(true);
    expect(limiter.take('k', 2)).toMatchObject({ allowed: false, retryAfter: 1 });
    expect(limiter.take('k', 1001).allowed).toBe(true);
    expect(limiter.take('other', 2).allowed).toBe(true);
    limiter.stop();
  });
});

describe('stripe webhooks', () => {
  const secret = 'whsec_test';
  const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs_1' } } });
  const sign = (payload, t, key = secret) => `t=${t},v1=${createHmac('sha256', key).update(`${t}.${payload}`).digest('hex')}`;
  const now = 1_700_000_000_000;

  it('accepts a valid signature', () => expect(verifyWebhook(body, sign(body, now / 1000), secret, { now })?.type).toBe('checkout.session.completed'));
  it('rejects a tampered body', () => expect(verifyWebhook(body.replace('cs_1', 'cs_2'), sign(body, now / 1000), secret, { now })).toBeNull());
  it('rejects the wrong secret', () => expect(verifyWebhook(body, sign(body, now / 1000, 'other'), secret, { now })).toBeNull());
  it('rejects an old timestamp', () => expect(verifyWebhook(body, sign(body, now / 1000 - 600), secret, { now })).toBeNull());
  it.each([undefined, '', 't=abc,v1=00', 'garbage'])('rejects header %s', (header) => expect(verifyWebhook(body, header, secret, { now })).toBeNull());
  it('rejects without a configured secret', () => expect(verifyWebhook(body, sign(body, now / 1000), '', { now })).toBeNull());

  it('builds a subscription checkout for pro', () => {
    const fields = checkoutFields({ plan: PLANS.pro, userId: 7, email: 'a@b.co', successUrl: 's', cancelUrl: 'c' });
    expect(fields.mode).toBe('subscription');
    expect(fields.line_items[0].price_data.recurring).toEqual({ interval: 'month' });
    expect(fields.client_reference_id).toBe('7');
  });
  it('builds a one-time checkout for lifetime', () => {
    const fields = checkoutFields({ plan: PLANS.lifetime, userId: 7, email: 'a@b.co', successUrl: 's', cancelUrl: 'c' });
    expect(fields.mode).toBe('payment');
    expect(fields.line_items[0].price_data.recurring).toBeUndefined();
    expect(fields.line_items[0].price_data.unit_amount).toBe(14900);
  });
});
