export const PLANS = {
  starter: {
    id: 'starter',
    name: 'Starter',
    price: 400,
    mode: 'payment',
    credits: 10,
    tagline: '10 videos, never expire',
    perks: ['10 videos or streams', 'Up to 20 clips per video', 'MP4 + vertical 9:16 export', 'Credits never expire']
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    price: 900,
    mode: 'subscription',
    monthly: 60,
    tagline: '60 videos every month',
    perks: ['60 videos or streams a month', 'Up to 20 clips per video', 'MP4 + vertical 9:16 export', 'Priority processing', 'Cancel anytime']
  },
  lifetime: {
    id: 'lifetime',
    name: 'Lifetime',
    price: 9600,
    mode: 'payment',
    unlimited: true,
    tagline: 'Unlimited. Pay once.',
    perks: ['Unlimited videos and streams', 'Up to 20 clips per video', 'MP4 + vertical 9:16 export', 'Priority processing', 'Every future feature']
  }
};

export const TRIAL_VISIBLE_CLIPS = 3;
export const MAX_CLIPS = 20;
const DAY = 86400000;
export const PRO_PERIOD = 31 * DAY;

export const isPro = (user, now = Date.now()) => (user?.pro_until ?? 0) > now;

const periodUsed = (user, now) => (now - (user?.period_start ?? 0) >= 30 * DAY ? 0 : (user?.period_used ?? 0));

export const entitlement = (user, now = Date.now()) => {
  if (!user) return { plan: 'none', canRun: false, isPaid: false };
  if (user.lifetime) return { plan: 'lifetime', canRun: true, isPaid: true, remaining: null };
  if (isPro(user, now)) {
    const remaining = Math.max(PLANS.pro.monthly - periodUsed(user, now), 0);
    if (remaining > 0) return { plan: 'pro', canRun: true, isPaid: true, remaining, proUntil: user.pro_until };
  }
  if (user.credits > 0) return { plan: 'starter', canRun: true, isPaid: true, remaining: user.credits };
  if (!user.trial_used) return { plan: 'trial', canRun: true, isPaid: false, remaining: 1 };
  return { plan: isPro(user, now) ? 'pro' : 'free', canRun: false, isPaid: isPro(user, now), remaining: 0 };
};

export const chargeFor = (user, now = Date.now()) => {
  const access = entitlement(user, now);
  if (!access.canRun) return null;
  return { lifetime: 'lifetime', pro: 'pro', starter: 'credit', trial: 'trial' }[access.plan];
};

export const applyCharge = async (db, user, charge, now = Date.now()) => {
  if (charge === 'pro') {
    const reset = now - (user.period_start ?? 0) >= 30 * DAY;
    await db.run('UPDATE users SET period_start = ?, period_used = ? WHERE id = ?', [
      reset ? now : user.period_start,
      (reset ? 0 : user.period_used) + 1,
      user.id
    ]);
  } else if (charge === 'credit') {
    const result = await db.run('UPDATE users SET credits = credits - 1 WHERE id = ? AND credits > 0', [user.id]);
    if (!result.changes) return false;
  } else if (charge === 'trial') {
    const result = await db.run('UPDATE users SET trial_used = 1 WHERE id = ? AND trial_used = 0', [user.id]);
    if (!result.changes) return false;
  }
  return true;
};

export const refundCharge = async (db, userId, charge) => {
  if (charge === 'pro') await db.run('UPDATE users SET period_used = GREATEST(period_used - 1, 0) WHERE id = ?', [userId]);
  else if (charge === 'credit') await db.run('UPDATE users SET credits = credits + 1 WHERE id = ?', [userId]);
  else if (charge === 'trial') await db.run('UPDATE users SET trial_used = 0 WHERE id = ?', [userId]);
};

export const grantPlan = async (db, userId, planId, { now = Date.now(), customer = null, subscription = null } = {}) => {
  if (planId === 'starter') await db.run('UPDATE users SET credits = credits + ? WHERE id = ?', [PLANS.starter.credits, userId]);
  else if (planId === 'lifetime') await db.run('UPDATE users SET lifetime = 1 WHERE id = ?', [userId]);
  else if (planId === 'pro') {
    await db.run(
      `UPDATE users SET pro_until = GREATEST(pro_until, ?) + ?, period_start = ?, period_used = 0,
       stripe_customer = COALESCE(?, stripe_customer), stripe_subscription = COALESCE(?, stripe_subscription) WHERE id = ?`,
      [now, PRO_PERIOD, now, customer, subscription, userId]
    );
  } else return false;
  return true;
};

// Undo a plan after a full refund or a chargeback, so nobody keeps what was paid back.
export const revokePlan = async (db, userId, planId, now = Date.now()) => {
  if (planId === 'starter') await db.run('UPDATE users SET credits = GREATEST(credits - ?, 0) WHERE id = ?', [PLANS.starter.credits, userId]);
  else if (planId === 'lifetime') await db.run('UPDATE users SET lifetime = 0 WHERE id = ?', [userId]);
  else if (planId === 'pro') await db.run('UPDATE users SET pro_until = ?, stripe_subscription = NULL WHERE id = ? AND pro_until > ?', [now, userId, now]);
  else return false;
  return true;
};

export const publicPlans = () =>
  Object.values(PLANS).map(({ id, name, price, mode, tagline, perks, credits, monthly, unlimited }) => ({
    id,
    name,
    price,
    mode,
    tagline,
    perks,
    credits: credits ?? null,
    monthly: monthly ?? null,
    unlimited: !!unlimited
  }));
