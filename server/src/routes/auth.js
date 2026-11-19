import { Router } from 'express';

import {
  SESSION_COOKIE,
  createSession,
  deleteSession,
  hashPassword,
  lastLoginCookie,
  normalizeEmail,
  parseCookies,
  sessionCookie,
  validateCredentials,
  verifyPassword
} from '../lib/auth.js';
import { asyncRoute } from '../lib/asyncRoute.js';
import { OAUTH_COOKIE, OAUTH_TTL_MS, exchangeGoogleCode, readOAuthCookie, startGoogleAuth } from '../lib/google.js';
import { entitlement } from '../lib/plans.js';

export const toMe = (user) =>
  user
    ? {
        email: user.email,
        createdAt: user.created_at,
        access: entitlement(user),
        canManageBilling: Boolean(user.stripe_customer)
      }
    : null;

const oauthCookie = (value, { secure }) =>
  [`${OAUTH_COOKIE}=${value}`, 'Path=/api/auth/google', 'HttpOnly', 'SameSite=Lax', secure ? 'Secure' : null, `Max-Age=${value ? OAUTH_TTL_MS / 1000 : 0}`]
    .filter(Boolean)
    .join('; ');

export const authRoutes = ({ db, config, limiter }) => {
  const router = Router();
  const google = config.google?.clientId && config.google?.clientSecret ? config.google : null;
  const secure = config.isProd;

  const startSession = async (res, userId, method) => {
    const { token, expiresAt } = await createSession(db, userId);
    res.append('Set-Cookie', sessionCookie(token, { secure, expiresAt }));
    res.append('Set-Cookie', lastLoginCookie(method, { secure }));
  };

  router.get('/providers', (_req, res) => res.json({ google: Boolean(google) }));

  router.post(
    '/signup',
    limiter.middleware((req) => `signup:${req.ip}`),
    asyncRoute(async (req, res) => {
      const credentials = validateCredentials(req.body ?? {});
      if (credentials.error) return res.status(400).json({ error: credentials.error });
      if (await db.get('SELECT 1 FROM users WHERE email = ?', [credentials.email])) {
        return res.status(409).json({ error: 'An account with this email already exists. Log in instead.' });
      }
      const passHash = await hashPassword(credentials.password);
      const user = await db.get(
        'INSERT INTO users (email, pass_hash, created_at) VALUES (?, ?, ?) ON CONFLICT (email) DO NOTHING RETURNING *',
        [credentials.email, passHash, Date.now()]
      );
      if (!user) return res.status(409).json({ error: 'An account with this email already exists. Log in instead.' });
      await startSession(res, user.id, 'email');
      return res.status(201).json({ user: toMe(user) });
    })
  );

  router.post(
    '/login',
    limiter.middleware((req) => `login:${req.ip}:${normalizeEmail(req.body?.email)}`),
    asyncRoute(async (req, res) => {
      const email = normalizeEmail(req.body?.email);
      const user = email ? await db.get('SELECT * FROM users WHERE email = ?', [email]) : null;
      const isValid = await verifyPassword(req.body?.password, user?.pass_hash || 'scrypt$00$00');
      if (user && !user.pass_hash && user.google_sub) {
        return res.status(401).json({ error: 'This account uses Google. Choose "Continue with Google" instead.', code: 'use_google' });
      }
      if (!user || !isValid) return res.status(401).json({ error: 'Email or password is incorrect.' });
      await startSession(res, user.id, 'email');
      return res.json({ user: toMe(user) });
    })
  );

  router.get(
    '/google',
    limiter.middleware((req) => `google:${req.ip}`),
    (req, res) => {
      if (!google) return res.status(404).json({ error: 'Google sign-in is not set up.' });
      const { url, cookieValue } = startGoogleAuth({ clientId: google.clientId, appOrigin: config.appOrigin, next: req.query.next });
      res.append('Set-Cookie', oauthCookie(cookieValue, { secure }));
      return res.redirect(302, url);
    }
  );

  router.get(
    '/google/callback',
    limiter.middleware((req) => `google:${req.ip}`),
    asyncRoute(async (req, res) => {
      if (!google) return res.status(404).json({ error: 'Google sign-in is not set up.' });
      const saved = readOAuthCookie(parseCookies(req.headers.cookie)[OAUTH_COOKIE]);
      res.append('Set-Cookie', oauthCookie('', { secure }));
      const fail = () => res.redirect(302, '/login?error=google');
      const { code, state } = req.query;
      if (!saved || typeof code !== 'string' || typeof state !== 'string' || state !== saved.state) return fail();

      const profile = await exchangeGoogleCode({
        code,
        verifier: saved.verifier,
        clientId: google.clientId,
        clientSecret: google.clientSecret,
        appOrigin: config.appOrigin,
        fetchImpl: google.fetch
      }).catch(() => null);
      if (!profile) return fail();

      const user = await db.tx(async (tx) => {
        const known = await tx.get('SELECT * FROM users WHERE google_sub = ?', [profile.sub]);
        if (known) return known;
        // Google has verified this address, so an existing email account with it is the same person.
        const byEmail = await tx.get('SELECT * FROM users WHERE email = ?', [profile.email]);
        if (byEmail) {
          if (byEmail.google_sub) return null;
          await tx.run('UPDATE users SET google_sub = ? WHERE id = ?', [profile.sub, byEmail.id]);
          return byEmail;
        }
        return tx.get("INSERT INTO users (email, pass_hash, created_at, google_sub) VALUES (?, '', ?, ?) RETURNING *", [
          profile.email,
          Date.now(),
          profile.sub
        ]);
      });
      if (!user) return fail();
      await startSession(res, user.id, 'google');
      return res.redirect(302, saved.next);
    })
  );

  router.post(
    '/logout',
    asyncRoute(async (req, res) => {
      await deleteSession(db, parseCookies(req.headers.cookie)[SESSION_COOKIE]);
      res.setHeader('Set-Cookie', sessionCookie('', { secure, expiresAt: 0 }));
      return res.status(204).end();
    })
  );

  return router;
};
