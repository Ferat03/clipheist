import { createHmac } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createSession, purgeExpiredSessions } from '../src/lib/auth.js';
import { checkoutFields } from '../src/lib/stripe.js';
import { PLANS } from '../src/lib/plans.js';
import { ORIGIN, createTestApp } from './helpers.js';

const sign = (body) => {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${createHmac('sha256', 'whsec_test').update(`${t}.${body}`).digest('hex')}`;
};

const fakeStripe = ({ sessions = {}, invoices = {}, charges = {} } = {}) => {
  const cancelled = [];
  return {
    cancelled,
    checkoutForPaymentIntent: async (pi) => sessions[pi] ?? null,
    invoice: async (id) => invoices[id],
    charge: async (id) => charges[id],
    cancelSubscription: async (id) => cancelled.push(id)
  };
};

const setup = async (stripe) => {
  const ctx = await createTestApp({ config: { stripeClient: stripe } });
  const agent = request.agent(ctx.app);
  await agent.post('/api/auth/signup').set('Origin', ORIGIN).send({ email: `u${Math.random().toString(36).slice(2)}@t.dev`, password: 'password123' }).expect(201);
  const { id } = await ctx.db.get('SELECT id FROM users ORDER BY id DESC LIMIT 1');
  const send = (type, object) => {
    const body = JSON.stringify({ type, data: { object } });
    return request(ctx.app).post('/api/billing/webhook').set('Content-Type', 'application/json').set('Stripe-Signature', sign(body)).send(body).expect(200);
  };
  const access = async () => (await agent.get('/api/me')).body.user.access;
  return { ctx, userId: id, send, access };
};

const session = (userId, plan, extra = {}) => ({
  id: `cs_${plan}`,
  payment_status: 'paid',
  client_reference_id: String(userId),
  metadata: { app: 'clipheist', plan, user_id: String(userId) },
  ...extra
});

describe('refunds and chargebacks', () => {
  it('takes Lifetime back after a full refund, once', async () => {
    const stripe = fakeStripe();
    const t = await setup(stripe);
    stripe.checkoutForPaymentIntent = async () => session(t.userId, 'lifetime');
    await t.send('checkout.session.completed', session(t.userId, 'lifetime'));
    expect((await t.access()).plan).toBe('lifetime');
    await t.send('charge.refunded', { id: 'ch_1', payment_intent: 'pi_1', amount: 9600, amount_refunded: 9600, refunded: true });
    expect((await t.access()).plan).toBe('trial');
    expect((await t.ctx.db.get("SELECT status FROM payments WHERE id = 'cs_lifetime'")).status).toBe('refunded');
  });

  it('keeps the plan after a partial refund', async () => {
    const stripe = fakeStripe();
    const t = await setup(stripe);
    stripe.checkoutForPaymentIntent = async () => session(t.userId, 'lifetime');
    await t.send('checkout.session.completed', session(t.userId, 'lifetime'));
    await t.send('charge.refunded', { id: 'ch_1', payment_intent: 'pi_1', amount: 9600, amount_refunded: 1000, refunded: false });
    expect((await t.access()).plan).toBe('lifetime');
  });

  it('removes the refunded Starter credits but never goes below zero', async () => {
    const stripe = fakeStripe();
    const t = await setup(stripe);
    stripe.checkoutForPaymentIntent = async () => session(t.userId, 'starter');
    await t.send('checkout.session.completed', session(t.userId, 'starter'));
    await t.ctx.db.run('UPDATE users SET credits = 4 WHERE id = ?', [t.userId]);
    await t.send('charge.refunded', { id: 'ch_2', payment_intent: 'pi_2', amount: 400, amount_refunded: 400, refunded: true });
    expect((await t.ctx.db.get('SELECT credits FROM users WHERE id = ?', [t.userId])).credits).toBe(0);
  });

  it('ends Pro and cancels the subscription on a chargeback', async () => {
    const stripe = fakeStripe({ charges: { ch_9: { id: 'ch_9', invoice: 'in_9' } }, invoices: { in_9: { id: 'in_9', subscription: 'sub_1' } } });
    const t = await setup(stripe);
    await t.send('checkout.session.completed', session(t.userId, 'pro', { customer: 'cus_1', subscription: 'sub_1' }));
    expect((await t.access()).plan).toBe('pro');
    await t.send('charge.dispute.created', { id: 'dp_1', charge: 'ch_9' });
    expect((await t.access()).plan).not.toBe('pro');
    expect(stripe.cancelled).toEqual(['sub_1']);
  });

  it('ignores payments from other products on the same Stripe account', async () => {
    const stripe = fakeStripe();
    const t = await setup(stripe);
    await t.send('checkout.session.completed', { ...session(t.userId, 'lifetime'), metadata: { app: 'invoxa', plan: 'lifetime' } });
    expect((await t.access()).plan).toBe('trial');
    stripe.checkoutForPaymentIntent = async () => ({ id: 'cs_other', metadata: { app: 'invoxa' } });
    await t.send('charge.refunded', { id: 'ch_x', payment_intent: 'pi_x', amount: 100, amount_refunded: 100, refunded: true });
  });
});

describe('checkout tagging', () => {
  it('tags one-time and subscription payments as ClipHeist', () => {
    const base = { userId: 7, email: 'a@b.co', successUrl: 'x', cancelUrl: 'y' };
    expect(checkoutFields({ ...base, plan: PLANS.lifetime }).payment_intent_data.metadata).toMatchObject({ app: 'clipheist', plan: 'lifetime' });
    expect(checkoutFields({ ...base, plan: PLANS.pro }).subscription_data.metadata).toMatchObject({ app: 'clipheist', plan: 'pro' });
  });
});

describe('session cleanup', () => {
  it('deletes only expired sessions', async () => {
    const t = await setup(null);
    await createSession(t.ctx.db, t.userId, 0);
    expect(await purgeExpiredSessions(t.ctx.db)).toBe(1);
    expect((await t.ctx.db.get('SELECT COUNT(*) AS n FROM sessions')).n).toBe(1);
  });
});
