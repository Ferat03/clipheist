import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openTestDb } from './db.js';
import { PLANS, applyCharge, chargeFor, entitlement, grantPlan, publicPlans, refundCharge } from '../src/lib/plans.js';

const NOW = 1_800_000_000_000;
const DAY = 86400000;

let db;
const makeUser = async (fields = {}) => {
  const { id } = await db.get('INSERT INTO users (email, pass_hash, created_at) VALUES (?, ?, ?) RETURNING id', [`u${Math.random()}@x.com`, 'h', NOW]);
  const keys = Object.keys(fields);
  if (keys.length) await db.run(`UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => fields[k]), id]);
  return db.get('SELECT * FROM users WHERE id = ?', [id]);
};
const reload = (user) => db.get('SELECT * FROM users WHERE id = ?', [user.id]);

beforeEach(async () => {
  db = await openTestDb();
});

afterEach(async () => {
  await db.close();
});

describe('entitlement', () => {
  it('no user cannot run', async () => expect(entitlement(null).canRun).toBe(false));
  it('a new account gets one trial run', async () => expect(entitlement(await makeUser(), NOW)).toMatchObject({ plan: 'trial', canRun: true, isPaid: false }));
  it('after the trial a free account cannot run', async () => expect(entitlement(await makeUser({ trial_used: 1 }), NOW)).toMatchObject({ plan: 'free', canRun: false }));
  it('lifetime is unlimited', async () => expect(entitlement(await makeUser({ lifetime: 1, trial_used: 1 }), NOW)).toMatchObject({ plan: 'lifetime', canRun: true, remaining: null }));
  it('credits count as starter', async () => expect(entitlement(await makeUser({ credits: 4, trial_used: 1 }), NOW)).toMatchObject({ plan: 'starter', remaining: 4 }));
  it('active pro shows the monthly remaining', async () =>
    expect(entitlement(await makeUser({ pro_until: NOW + DAY, period_start: NOW - DAY, period_used: 10 }), NOW)).toMatchObject({ plan: 'pro', remaining: 50 }));
  it('expired pro falls back to credits', async () =>
    expect(entitlement(await makeUser({ pro_until: NOW - 1, credits: 2, trial_used: 1 }), NOW)).toMatchObject({ plan: 'starter' }));
  it('pro over quota falls back to credits', async () =>
    expect(entitlement(await makeUser({ pro_until: NOW + DAY, period_start: NOW - DAY, period_used: 60, credits: 3 }), NOW)).toMatchObject({ plan: 'starter' }));
  it('pro over quota without credits cannot run', async () =>
    expect(entitlement(await makeUser({ pro_until: NOW + DAY, period_start: NOW - DAY, period_used: 60, trial_used: 1 }), NOW)).toMatchObject({ plan: 'pro', canRun: false, isPaid: true }));
  it('a stale pro period resets the quota', async () =>
    expect(entitlement(await makeUser({ pro_until: NOW + DAY, period_start: NOW - 40 * DAY, period_used: 60 }), NOW)).toMatchObject({ plan: 'pro', remaining: 60 }));
  it('lifetime wins over everything', async () => expect(entitlement(await makeUser({ lifetime: 1, credits: 5, pro_until: NOW + DAY }), NOW).plan).toBe('lifetime'));
});

describe('charges', () => {
  it.each([
    [{}, 'trial'],
    [{ trial_used: 1 }, null],
    [{ lifetime: 1 }, 'lifetime'],
    [{ credits: 1, trial_used: 1 }, 'credit'],
    [{ pro_until: NOW + DAY, period_start: NOW }, 'pro']
  ])('chargeFor(%j) = %s', async (fields, expected) => expect(chargeFor(await makeUser(fields), NOW)).toBe(expected));

  it('a credit charge removes one credit', async () => {
    const user = await makeUser({ credits: 2 });
    expect(await applyCharge(db, user, 'credit', NOW)).toBe(true);
    expect((await reload(user)).credits).toBe(1);
  });

  it('a credit charge fails at zero credits', async () => {
    const user = await makeUser({ credits: 0 });
    expect(await applyCharge(db, user, 'credit', NOW)).toBe(false);
    expect((await reload(user)).credits).toBe(0);
  });

  it('a trial charge can only happen once', async () => {
    const user = await makeUser();
    expect(await applyCharge(db, user, 'trial', NOW)).toBe(true);
    expect(await applyCharge(db, user, 'trial', NOW)).toBe(false);
  });

  it('a pro charge counts against the period', async () => {
    const user = await makeUser({ pro_until: NOW + DAY, period_start: NOW - DAY, period_used: 3 });
    await applyCharge(db, user, 'pro', NOW);
    expect((await reload(user)).period_used).toBe(4);
  });

  it('a pro charge in a new period starts a fresh count', async () => {
    const user = await makeUser({ pro_until: NOW + DAY, period_start: NOW - 31 * DAY, period_used: 59 });
    await applyCharge(db, user, 'pro', NOW);
    expect((await reload(user))).toMatchObject({ period_used: 1, period_start: NOW });
  });

  it('a lifetime charge changes nothing', async () => {
    const user = await makeUser({ lifetime: 1 });
    expect(await applyCharge(db, user, 'lifetime', NOW)).toBe(true);
    expect((await reload(user))).toMatchObject({ credits: 0, period_used: 0, trial_used: 0 });
  });

  it.each([
    ['credit', { credits: 1 }, { credits: 2 }],
    ['trial', { trial_used: 1 }, { trial_used: 0 }],
    ['pro', { period_used: 5 }, { period_used: 4 }],
    ['pro', { period_used: 0 }, { period_used: 0 }],
    ['lifetime', { lifetime: 1 }, { lifetime: 1 }]
  ])('refunding %s restores the balance', async (charge, before, after) => {
    const user = await makeUser(before);
    await refundCharge(db, user.id, charge);
    expect((await reload(user))).toMatchObject(after);
  });
});

describe('grantPlan', () => {
  it('starter adds 10 credits', async () => {
    const user = await makeUser({ credits: 3 });
    await grantPlan(db, user.id, 'starter', { now: NOW });
    expect((await reload(user)).credits).toBe(13);
  });
  it('lifetime unlocks unlimited', async () => {
    const user = await makeUser();
    await grantPlan(db, user.id, 'lifetime', { now: NOW });
    expect((await reload(user)).lifetime).toBe(1);
  });
  it('pro extends from now and resets the quota', async () => {
    const user = await makeUser({ period_used: 40 });
    await grantPlan(db, user.id, 'pro', { now: NOW, customer: 'cus_1', subscription: 'sub_1' });
    expect((await reload(user))).toMatchObject({ period_used: 0, period_start: NOW, stripe_customer: 'cus_1', stripe_subscription: 'sub_1' });
    expect((await reload(user)).pro_until).toBe(NOW + 31 * DAY);
  });
  it('pro renewal stacks on an active period', async () => {
    const user = await makeUser({ pro_until: NOW + 5 * DAY });
    await grantPlan(db, user.id, 'pro', { now: NOW });
    expect((await reload(user)).pro_until).toBe(NOW + 36 * DAY);
  });
  it('rejects unknown plans', async () => expect(await grantPlan(db, (await makeUser()).id, 'gold', { now: NOW })).toBe(false));
});

describe('publicPlans', () => {
  it('lists the three plans with prices', async () => {
    const plans = publicPlans();
    expect(plans.map((plan) => plan.id)).toEqual(['starter', 'pro', 'lifetime']);
    expect(plans.find((plan) => plan.id === 'lifetime').unlimited).toBe(true);
  });
  it('lifetime is cheaper than 8 months of pro', async () => expect(PLANS.lifetime.price).toBeLessThan(PLANS.pro.price * 8));
  it('pro is cheaper per video than starter', async () => expect(PLANS.pro.price / PLANS.pro.monthly).toBeLessThan(PLANS.starter.price / PLANS.starter.credits));
});
