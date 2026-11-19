import { createHash, randomBytes } from 'node:crypto';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
export const OAUTH_COOKIE = 'ch_oauth';
export const OAUTH_TTL_MS = 10 * 60 * 1000;

export const googleRedirectUri = (appOrigin) => `${appOrigin}/api/auth/google/callback`;

export const safeNext = (value) => (typeof value === 'string' && /^\/(?![/\\])/.test(value) && value.length <= 2000 ? value : '/app');

export const startGoogleAuth = ({ clientId, appOrigin, next }) => {
  const state = randomBytes(24).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: googleRedirectUri(appOrigin),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account'
  }).toString();
  const cookieValue = Buffer.from(JSON.stringify({ state, verifier, next: safeNext(next) })).toString('base64url');
  return { url: url.toString(), cookieValue };
};

export const readOAuthCookie = (value) => {
  try {
    const parsed = JSON.parse(Buffer.from(String(value ?? ''), 'base64url').toString('utf8'));
    return typeof parsed?.state === 'string' && typeof parsed?.verifier === 'string' ? { ...parsed, next: safeNext(parsed.next) } : null;
  } catch {
    return null;
  }
};

const decodeJwtPayload = (jwt) => {
  const part = String(jwt ?? '').split('.')[1];
  if (!part) return null;
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
};

// The ID token comes straight from Google's token endpoint over TLS, in exchange for a
// one-time code and our client secret, so its claims can be trusted without checking the
// signature (OpenID Connect Core 3.1.3.7). We still check issuer, audience and expiry.
export const exchangeGoogleCode = async ({ code, verifier, clientId, clientSecret, appOrigin, fetchImpl = fetch, now = Date.now() }) => {
  const response = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: googleRedirectUri(appOrigin),
      grant_type: 'authorization_code',
      code_verifier: verifier
    }).toString()
  });
  if (!response.ok) return null;
  const claims = decodeJwtPayload((await response.json().catch(() => null))?.id_token);
  if (!claims || !ISSUERS.has(claims.iss) || claims.aud !== clientId || !(Number(claims.exp) * 1000 > now)) return null;
  if (typeof claims.sub !== 'string' || !claims.sub || typeof claims.email !== 'string') return null;
  if (claims.email_verified !== true && claims.email_verified !== 'true') return null;
  return { sub: claims.sub, email: claims.email.trim().toLowerCase() };
};
