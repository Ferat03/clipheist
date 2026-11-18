import { beforeEach, describe, expect, it } from 'vitest';

import { openDb } from '../src/lib/db.js';
import { PLANS, applyCharge, chargeFor, entitlement, grantPlan, publicPlans, refundCharge } from '../src/lib/plans.js';

const NOW = 1_800_000_000_000;
const DAY = 86400000;

let db;
const makeUser = (fields = {}) => {
  const { lastInsertRowid } = db.prepare('INSERT INTO users (email, pass_hash, created_at) VALUES (?, ?, ?)').run(`u${Math.random()}@x.com`, 'h', NOW);
  const keys = Object.keys(fields);
  if (keys.length) db.prepare(`UPDATE users SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...fields, id: lastInsertRowid });
  return db.prepare('SELECT * FROM users WHERE id = ?').get(lastInsertRowid);
};
const reload = (user) => db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);

beforeEach(() => {
  db = openDb();
});

describe('entitlement', () => {
  it('no user cannot run', () => expect(entitlement(null).canRun).toBe(false));
  it('a new account gets one trial run', () => expect(entitlement(makeUser(), NOW)).toMatchObject({ plan: 'trial', canRun: true, isPaid: false }));
  it('after the trial a free account cannot run', () => expect(entitlement(makeUser({ trial_used: 1 }), NOW)).toMatchObject({ plan: 'free', canRun: false }));
  it('lifetime is unlimited', () => expect(entitlement(makeUser({ lifetime: 1, trial_used: 1 }), NOW)).toMatchObject({ plan: 'lifetime', canRun: true, remaining: null }));
  it('credits count as starter', () => expect(entitlement(makeUser({ credits: 4, trial_used: 1 }), NOW)).toMatchObject({ plan: 'starter', remaining: 4 }));
  it('active pro shows the monthly remaining', () =>
    expect(entitlement(makeUser({ pro_until: NOW + DAY, period_start: NOW - DAY, period_used: 10 }), NOW)).toMatchObject({ plan: 'pro', remaining: 50 }));
  it('expired pro falls back to credits', () =>
    expect(entitlement(makeUser({ pro_until: NOW - 1, credits: 2, trial_used: 1 }), NOW)).toMatchObject({ plan: 'starter' }));
  it('pro over quota falls back to credits', () =>
    expect(entitlement(makeUser({ pro_until: NOW + DAY, period_start: NOW - DAY, period_used: 60, credits: 3 }), NOW)).toMatchObject({ plan: 'starter' }));
  it('pro over quota without credits cannot run', () =>
    expect(entitlement(makeUser({ pro_until: NOW + DAY, period_start: NOW - DAY, period_used: 60, trial_used: 1 }), NOW)).toMatchObject({ plan: 'pro', canRun: false, isPaid: true }));
  it('a stale pro period resets the quota', () =>
    expect(entitlement(makeUser({ pro_until: NOW + DAY, period_start: NOW - 40 * DAY, period_used: 60 }), NOW)).toMatchObject({ plan: 'pro', remaining: 60 }));
  it('lifetime wins over everything', () => expect(entitlement(makeUser({ lifetime: 1, credits: 5, pro_until: NOW + DAY }), NOW).plan).toBe('lifetime'));
});

describe('charges', () => {
  it.each([
    [{}, 'trial'],
    [{ trial_used: 1 }, null],
    [{ lifetime: 1 }, 'lifetime'],
    [{ credits: 1, trial_used: 1 }, 'credit'],
    [{ pro_until: NOW + DAY, period_start: NOW }, 'pro']
  ])('chargeFor(%j) = %s', (fields, expected) => expect(chargeFor(makeUser(fields), NOW)).toBe(expected));

  it('a credit charge removes one credit', () => {
    const user = makeUser({ credits: 2 });
    expect(applyCharge(db, user, 'credit', NOW)).toBe(true);
    expect(reload(user).credits).toBe(1);
  });

  it('a credit charge fails at zero credits', () => {
    const user = makeUser({ credits: 0 });
    expect(applyCharge(db, user, 'credit', NOW)).toBe(false);
    expect(reload(user).credits).toBe(0);
  });

  it('a trial charge can only happen once', () => {
    const user = makeUser();
    expect(applyCharge(db, user, 'trial', NOW)).toBe(true);
    expect(applyCharge(db, user, 'trial', NOW)).toBe(false);
  });

  it('a pro charge counts against the period', () => {
    const user = makeUser({ pro_until: NOW + DAY, period_start: NOW - DAY, period_used: 3 });
    applyCharge(db, user, 'pro', NOW);
    expect(reload(user).period_used).toBe(4);
  });

  it('a pro charge in a new period starts a fresh count', () => {
    const user = makeUser({ pro_until: NOW + DAY, period_start: NOW - 31 * DAY, period_used: 59 });
    applyCharge(db, user, 'pro', NOW);
    expect(reload(user)).toMatchObject({ period_used: 1, period_start: NOW });
  });

  it('a lifetime charge changes nothing', () => {
    const user = makeUser({ lifetime: 1 });
    expect(applyCharge(db, user, 'lifetime', NOW)).toBe(true);
    expect(reload(user)).toMatchObject({ credits: 0, period_used: 0, trial_used: 0 });
  });

  it.each([
    ['credit', { credits: 1 }, { credits: 2 }],
    ['trial', { trial_used: 1 }, { trial_used: 0 }],
    ['pro', { period_used: 5 }, { period_used: 4 }],
    ['pro', { period_used: 0 }, { period_used: 0 }],
    ['lifetime', { lifetime: 1 }, { lifetime: 1 }]
  ])('refunding %s restores the balance', (charge, before, after) => {
    const user = makeUser(before);
    refundCharge(db, user.id, charge);
    expect(reload(user)).toMatchObject(after);
  });
});

describe('grantPlan', () => {
  it('starter adds 10 credits', () => {
    const user = makeUser({ credits: 3 });
    grantPlan(db, user.id, 'starter', { now: NOW });
    expect(reload(user).credits).toBe(13);
  });
  it('lifetime unlocks unlimited', () => {
    const user = makeUser();
    grantPlan(db, user.id, 'lifetime', { now: NOW });
    expect(reload(user).lifetime).toBe(1);
  });
  it('pro extends from now and resets the quota', () => {
    const user = makeUser({ period_used: 40 });
    grantPlan(db, user.id, 'pro', { now: NOW, customer: 'cus_1', subscription: 'sub_1' });
    expect(reload(user)).toMatchObject({ period_used: 0, period_start: NOW, stripe_customer: 'cus_1', stripe_subscription: 'sub_1' });
    expect(reload(user).pro_until).toBe(NOW + 31 * DAY);
  });
  it('pro renewal stacks on an active period', () => {
    const user = makeUser({ pro_until: NOW + 5 * DAY });
    grantPlan(db, user.id, 'pro', { now: NOW });
    expect(reload(user).pro_until).toBe(NOW + 36 * DAY);
  });
  it('rejects unknown plans', () => expect(grantPlan(db, makeUser().id, 'gold', { now: NOW })).toBe(false));
});

describe('publicPlans', () => {
  it('lists the three plans with prices', () => {
    const plans = publicPlans();
    expect(plans.map((plan) => plan.id)).toEqual(['starter', 'pro', 'lifetime']);
    expect(plans.find((plan) => plan.id === 'lifetime').unlimited).toBe(true);
  });
  it('lifetime is cheaper than 8 months of pro', () => expect(PLANS.lifetime.price).toBeLessThan(PLANS.pro.price * 8));
  it('pro is cheaper per video than starter', () => expect(PLANS.pro.price / PLANS.pro.monthly).toBeLessThan(PLANS.starter.price / PLANS.starter.credits));
});
