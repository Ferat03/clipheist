import { randomBytes } from 'node:crypto';
import express, { Router } from 'express';

import { PLANS, grantPlan, publicPlans } from '../lib/plans.js';
import { checkoutFields, createCheckoutSession, verifyWebhook } from '../lib/stripe.js';

const markPaid = (db, paymentId) =>
  db
    .prepare("UPDATE payments SET status = 'paid', completed_at = ? WHERE id = ? AND status = 'pending'")
    .run(Date.now(), paymentId).changes > 0;

export const handleStripeEvent = (db, event) => {
  const object = event?.data?.object;
  if (event?.type === 'checkout.session.completed') {
    const plan = object?.metadata?.plan;
    const userId = Number(object?.client_reference_id);
    if (!PLANS[plan] || !Number.isInteger(userId)) return false;
    db.prepare("INSERT OR IGNORE INTO payments (id, user_id, plan, status, created_at) VALUES (?, ?, ?, 'pending', ?)").run(
      object.id,
      userId,
      plan,
      Date.now()
    );
    if (!markPaid(db, object.id)) return false;
    return grantPlan(db, userId, plan, { customer: object.customer ?? null, subscription: object.subscription ?? null });
  }
  if (event?.type === 'invoice.paid' && object?.billing_reason === 'subscription_cycle') {
    const user = db.prepare('SELECT id FROM users WHERE stripe_subscription = ?').get(object.subscription);
    if (!user) return false;
    db.prepare("INSERT OR IGNORE INTO payments (id, user_id, plan, status, created_at, completed_at) VALUES (?, ?, 'pro', 'paid', ?, ?)").run(
      object.id,
      user.id,
      Date.now(),
      Date.now()
    );
    return grantPlan(db, user.id, 'pro');
  }
  return false;
};

export const billingRoutes = ({ db, config }) => {
  const router = Router();
  const checkoutMode = config.stripeKey ? 'stripe' : config.devCheckout ? 'test' : 'off';

  router.get('/plans', (_req, res) => res.json({ plans: publicPlans(), checkout: checkoutMode }));

  router.post('/checkout', express.json({ limit: '2kb' }), async (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Create an account first.' });
    const plan = PLANS[req.body?.plan];
    if (!plan) return res.status(400).json({ error: 'Pick a plan.' });
    if (req.user.lifetime) return res.status(400).json({ error: 'You already have Lifetime access.' });

    if (checkoutMode === 'stripe') {
      try {
        const session = await createCheckoutSession(
          config.stripeKey,
          checkoutFields({
            plan,
            userId: req.user.id,
            email: req.user.email,
            successUrl: `${config.appOrigin}/app?upgraded=${plan.id}`,
            cancelUrl: `${config.appOrigin}/pricing`
          })
        );
        db.prepare("INSERT INTO payments (id, user_id, plan, status, created_at) VALUES (?, ?, ?, 'pending', ?)").run(
          session.id,
          req.user.id,
          plan.id,
          Date.now()
        );
        return res.json({ url: session.url });
      } catch {
        return res.status(502).json({ error: 'Checkout is unavailable right now. Try again shortly.' });
      }
    }
    if (checkoutMode === 'test') {
      const id = `test_${randomBytes(12).toString('base64url')}`;
      db.prepare("INSERT INTO payments (id, user_id, plan, status, created_at) VALUES (?, ?, ?, 'pending', ?)").run(
        id,
        req.user.id,
        plan.id,
        Date.now()
      );
      return res.json({ url: `/checkout/test?id=${id}&plan=${plan.id}` });
    }
    return res.status(503).json({ error: 'Checkout is not configured.' });
  });

  router.post('/test-complete', express.json({ limit: '2kb' }), (req, res) => {
    if (checkoutMode !== 'test') return res.status(404).json({ error: 'Not found.' });
    if (!req.user) return res.status(401).json({ error: 'Log in to continue.' });
    const payment = db.prepare('SELECT * FROM payments WHERE id = ? AND user_id = ?').get(String(req.body?.id ?? ''), req.user.id);
    if (!payment) return res.status(404).json({ error: 'Checkout not found.' });
    if (!markPaid(db, payment.id)) return res.status(409).json({ error: 'This checkout was already completed.' });
    grantPlan(db, req.user.id, payment.plan);
    return res.json({ plan: payment.plan });
  });

  router.post('/webhook', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
    const event = verifyWebhook(req.body?.toString('utf8'), req.headers['stripe-signature'], config.stripeWebhookSecret);
    if (!event) return res.status(400).json({ error: 'Invalid signature.' });
    handleStripeEvent(db, event);
    return res.json({ received: true });
  });

  return router;
};
