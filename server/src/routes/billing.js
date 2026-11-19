import { randomBytes } from 'node:crypto';
import express, { Router } from 'express';

import { asyncRoute } from '../lib/asyncRoute.js';
import { PLANS, grantPlan, isPro, publicPlans, revokePlan } from '../lib/plans.js';
import { STRIPE_APP, checkoutFields, createCheckoutSession, createPortalSession, invoiceSubscription, stripeClient, verifyWebhook } from '../lib/stripe.js';

const PAID = new Set(['paid', 'no_payment_required']);

const markPaid = async (db, paymentId) =>
  (await db.run("UPDATE payments SET status = 'paid', completed_at = ? WHERE id = ? AND status = 'pending'", [Date.now(), paymentId]))
    .changes > 0;

const isOurs = (metadata) => Boolean(PLANS[metadata?.plan]) && (!metadata?.app || metadata.app === STRIPE_APP);

const markRefunded = async (db, paymentId) =>
  (await db.run("UPDATE payments SET status = 'refunded' WHERE id = ? AND status = 'paid'", [paymentId])).changes > 0;

// A fully refunded or disputed charge takes back what it bought. Partial refunds keep the plan.
const takeBack = async (db, stripe, charge) => {
  if (!stripe || !charge) return false;
  if (charge.payment_intent) {
    const session = await stripe.checkoutForPaymentIntent(charge.payment_intent);
    if (session && isOurs(session.metadata)) {
      const userId = Number(session.client_reference_id);
      if (!Number.isInteger(userId) || !(await markRefunded(db, session.id))) return false;
      return revokePlan(db, userId, session.metadata.plan);
    }
  }
  if (charge.invoice) {
    const subscription = invoiceSubscription(await stripe.invoice(charge.invoice));
    const user = subscription ? await db.get('SELECT id FROM users WHERE stripe_subscription = ?', [subscription]) : null;
    if (!user) return false;
    await stripe.cancelSubscription(subscription).catch(() => null);
    return revokePlan(db, user.id, 'pro');
  }
  return false;
};

export const handleStripeEvent = async (db, event, stripe = null) => {
  const object = event?.data?.object;
  if (event?.type === 'charge.refunded') {
    if (!object?.refunded && !(object?.amount_refunded >= object?.amount)) return false;
    return takeBack(db, stripe, object);
  }
  if (event?.type === 'charge.dispute.created') {
    if (!stripe || !object?.charge) return false;
    return takeBack(db, stripe, await stripe.charge(object.charge));
  }
  // Card payments arrive paid in checkout.session.completed. Delayed methods (bank debits) arrive
  // unpaid there and are granted only on checkout.session.async_payment_succeeded.
  if (event?.type === 'checkout.session.completed' || event?.type === 'checkout.session.async_payment_succeeded') {
    if (!PAID.has(object?.payment_status) || !isOurs(object?.metadata)) return false;
    const plan = object?.metadata?.plan;
    const userId = Number(object?.client_reference_id);
    if (!PLANS[plan] || !Number.isInteger(userId)) return false;
    await db.run("INSERT INTO payments (id, user_id, plan, status, created_at) VALUES (?, ?, ?, 'pending', ?) ON CONFLICT (id) DO NOTHING", [
      object.id,
      userId,
      plan,
      Date.now()
    ]);
    if (!(await markPaid(db, object.id))) return false;
    return grantPlan(db, userId, plan, { customer: object.customer ?? null, subscription: object.subscription ?? null });
  }
  if (event?.type === 'invoice.paid' && object?.billing_reason === 'subscription_cycle') {
    const subscription = invoiceSubscription(object);
    if (!subscription) return false;
    const user = await db.get('SELECT id FROM users WHERE stripe_subscription = ?', [subscription]);
    if (!user) return false;
    const inserted = await db.run(
      "INSERT INTO payments (id, user_id, plan, status, created_at, completed_at) VALUES (?, ?, 'pro', 'paid', ?, ?) ON CONFLICT (id) DO NOTHING",
      [object.id, user.id, Date.now(), Date.now()]
    );
    if (!inserted.changes) return false;
    return grantPlan(db, user.id, 'pro');
  }
  // Cancelled Pro keeps working until the paid month ends; forgetting the subscription lets them subscribe again.
  if (event?.type === 'customer.subscription.deleted' && object?.id) {
    return (await db.run('UPDATE users SET stripe_subscription = NULL WHERE stripe_subscription = ?', [object.id])).changes > 0;
  }
  return false;
};

export const billingRoutes = ({ db, config }) => {
  const router = Router();
  const checkoutMode = config.stripeKey ? 'stripe' : config.devCheckout ? 'test' : 'off';
  const stripe = config.stripeClient ?? stripeClient(config.stripeKey);

  router.get('/plans', (_req, res) => res.json({ plans: publicPlans(), checkout: checkoutMode }));

  router.post('/checkout', express.json({ limit: '2kb' }), asyncRoute(async (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Create an account first.' });
    const plan = PLANS[req.body?.plan];
    if (!plan) return res.status(400).json({ error: 'Pick a plan.' });
    if (req.user.lifetime) return res.status(400).json({ error: 'You already have Lifetime access.' });
    if (plan.id === 'pro' && req.user.stripe_subscription && isPro(req.user)) {
      return res.status(400).json({ error: 'You already have Pro. Manage it from your dashboard.' });
    }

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
        await db.run("INSERT INTO payments (id, user_id, plan, status, created_at) VALUES (?, ?, ?, 'pending', ?)", [
          session.id,
          req.user.id,
          plan.id,
          Date.now()
        ]);
        return res.json({ url: session.url });
      } catch {
        return res.status(502).json({ error: 'Checkout is unavailable right now. Try again shortly.' });
      }
    }
    if (checkoutMode === 'test') {
      const id = `test_${randomBytes(12).toString('base64url')}`;
      await db.run("INSERT INTO payments (id, user_id, plan, status, created_at) VALUES (?, ?, ?, 'pending', ?)", [
        id,
        req.user.id,
        plan.id,
        Date.now()
      ]);
      return res.json({ url: `/checkout/test?id=${id}&plan=${plan.id}` });
    }
    return res.status(503).json({ error: 'Checkout is not configured.' });
  }));

  router.post('/portal', asyncRoute(async (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Log in to continue.' });
    if (checkoutMode !== 'stripe' || !req.user.stripe_customer) return res.status(404).json({ error: 'No billing to manage yet.' });
    try {
      const session = await createPortalSession(config.stripeKey, {
        customer: req.user.stripe_customer,
        returnUrl: `${config.appOrigin}/app`,
        configuration: config.stripePortalConfig
      });
      return res.json({ url: session.url });
    } catch {
      return res.status(502).json({ error: 'Billing is unavailable right now. Try again shortly.' });
    }
  }));

  router.post('/test-complete', express.json({ limit: '2kb' }), asyncRoute(async (req, res) => {
    if (checkoutMode !== 'test') return res.status(404).json({ error: 'Not found.' });
    if (!req.user) return res.status(401).json({ error: 'Log in to continue.' });
    const payment = await db.get('SELECT * FROM payments WHERE id = ? AND user_id = ?', [String(req.body?.id ?? ''), req.user.id]);
    if (!payment) return res.status(404).json({ error: 'Checkout not found.' });
    if (!(await markPaid(db, payment.id))) return res.status(409).json({ error: 'This checkout was already completed.' });
    await grantPlan(db, req.user.id, payment.plan);
    return res.json({ plan: payment.plan });
  }));

  router.post('/webhook', express.raw({ type: '*/*', limit: '1mb' }), asyncRoute(async (req, res) => {
    const event = verifyWebhook(req.body?.toString('utf8'), req.headers['stripe-signature'], config.stripeWebhookSecret);
    if (!event) return res.status(400).json({ error: 'Invalid signature.' });
    try {
      await handleStripeEvent(db, event, stripe);
    } catch {
      return res.status(500).json({ error: 'Could not process the event.' });
    }
    return res.json({ received: true });
  }));

  return router;
};
