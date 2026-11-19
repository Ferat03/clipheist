import { createHmac, timingSafeEqual } from 'node:crypto';

const STRIPE_API = 'https://api.stripe.com/v1';
// Tags every ClipHeist payment, so events for other products on the same Stripe account are ignored.
export const STRIPE_APP = 'clipheist';

const form = (fields, prefix = '') =>
  Object.entries(fields).flatMap(([key, value]) => {
    const name = prefix ? `${prefix}[${key}]` : key;
    if (value === undefined || value === null) return [];
    if (typeof value === 'object') return form(value, name);
    return [[name, String(value)]];
  });

export const checkoutFields = ({ plan, userId, email, successUrl, cancelUrl }) => ({
  mode: plan.mode,
  success_url: successUrl,
  cancel_url: cancelUrl,
  client_reference_id: String(userId),
  customer_email: email,
  allow_promotion_codes: 'true',
  metadata: { app: STRIPE_APP, plan: plan.id, user_id: String(userId) },
  ...(plan.mode === 'subscription'
    ? { subscription_data: { description: `ClipHeist ${plan.name}`, metadata: { app: STRIPE_APP, plan: plan.id, user_id: String(userId) } } }
    : { payment_intent_data: { description: `ClipHeist ${plan.name}`, metadata: { app: STRIPE_APP, plan: plan.id, user_id: String(userId) } } }),
  line_items: {
    0: {
      quantity: 1,
      price_data: {
        currency: 'usd',
        unit_amount: plan.price,
        product_data: { name: `ClipHeist ${plan.name}` },
        ...(plan.mode === 'subscription' ? { recurring: { interval: 'month' } } : {})
      }
    }
  }
});

const stripePost = async (secretKey, path, fields, fetchImpl = fetch) => {
  const response = await fetchImpl(`${STRIPE_API}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form(fields)).toString()
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.message ?? 'Stripe request failed');
  return data;
};

const stripeRequest = async (secretKey, method, path, query, fetchImpl = fetch) => {
  const qs = query ? `?${new URLSearchParams(form(query)).toString()}` : '';
  const response = await fetchImpl(`${STRIPE_API}${path}${qs}`, { method, headers: { Authorization: `Bearer ${secretKey}` } });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.message ?? 'Stripe request failed');
  return data;
};

// Small Stripe client used by the webhook handler (injectable for tests).
export const stripeClient = (secretKey, fetchImpl = fetch) =>
  secretKey
    ? {
        checkoutForPaymentIntent: async (paymentIntent) =>
          (await stripeRequest(secretKey, 'GET', '/checkout/sessions', { payment_intent: paymentIntent, limit: 1 }, fetchImpl)).data?.[0] ?? null,
        charge: (id) => stripeRequest(secretKey, 'GET', `/charges/${encodeURIComponent(id)}`, null, fetchImpl),
        invoice: (id) => stripeRequest(secretKey, 'GET', `/invoices/${encodeURIComponent(id)}`, null, fetchImpl),
        cancelSubscription: (id) => stripeRequest(secretKey, 'DELETE', `/subscriptions/${encodeURIComponent(id)}`, null, fetchImpl)
      }
    : null;

export const createCheckoutSession = (secretKey, fields, fetchImpl = fetch) => stripePost(secretKey, '/checkout/sessions', fields, fetchImpl);

// Stripe's hosted customer portal: cancel Pro, change card, download invoices.
export const createPortalSession = (secretKey, { customer, returnUrl, configuration }, fetchImpl = fetch) =>
  stripePost(secretKey, '/billing_portal/sessions', { customer, return_url: returnUrl, configuration: configuration || undefined }, fetchImpl);

// Invoices carry the subscription id at the top level on older API versions and under
// parent.subscription_details on newer ones (2025-03-31 onward).
export const invoiceSubscription = (invoice) => invoice?.subscription ?? invoice?.parent?.subscription_details?.subscription ?? null;

export const verifyWebhook = (rawBody, header, secret, { now = Date.now(), toleranceSeconds = 300 } = {}) => {
  if (!secret || !header || !rawBody) return null;
  const parts = Object.fromEntries(
    String(header)
      .split(',')
      .map((part) => part.split('='))
      .filter(([key, value]) => key && value && key !== 'v1')
  );
  const signatures = String(header)
    .split(',')
    .filter((part) => part.startsWith('v1='))
    .map((part) => part.slice(3));
  const timestamp = Number(parts.t);
  if (!Number.isFinite(timestamp) || !signatures.length) return null;
  if (Math.abs(now / 1000 - timestamp) > toleranceSeconds) return null;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const matches = signatures.some((signature) => {
    const a = Buffer.from(signature, 'hex');
    const b = Buffer.from(expected, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  });
  if (!matches) return null;
  try {
    return JSON.parse(rawBody);
  } catch {
    return null;
  }
};
