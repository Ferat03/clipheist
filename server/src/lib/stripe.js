import { createHmac, timingSafeEqual } from 'node:crypto';

const STRIPE_API = 'https://api.stripe.com/v1';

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
  metadata: { plan: plan.id, user_id: String(userId) },
  ...(plan.mode === 'subscription' ? { subscription_data: { metadata: { plan: plan.id, user_id: String(userId) } } } : {}),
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

export const createCheckoutSession = async (secretKey, fields, fetchImpl = fetch) => {
  const response = await fetchImpl(`${STRIPE_API}/checkout/sessions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form(fields)).toString()
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.message ?? 'Stripe checkout failed');
  return data;
};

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
