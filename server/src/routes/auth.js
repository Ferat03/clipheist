import { Router } from 'express';

import {
  SESSION_COOKIE,
  createSession,
  deleteSession,
  hashPassword,
  normalizeEmail,
  parseCookies,
  sessionCookie,
  validateCredentials,
  verifyPassword
} from '../lib/auth.js';
import { entitlement } from '../lib/plans.js';

export const toMe = (user) =>
  user
    ? {
        email: user.email,
        createdAt: user.created_at,
        access: entitlement(user)
      }
    : null;

export const authRoutes = ({ db, config, limiter }) => {
  const router = Router();
  const startSession = (res, userId) => {
    const { token, expiresAt } = createSession(db, userId);
    res.setHeader('Set-Cookie', sessionCookie(token, { secure: config.isProd, expiresAt }));
  };

  router.post('/signup', limiter.middleware((req) => `signup:${req.ip}`), async (req, res) => {
    const credentials = validateCredentials(req.body ?? {});
    if (credentials.error) return res.status(400).json({ error: credentials.error });
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(credentials.email)) {
      return res.status(409).json({ error: 'An account with this email already exists. Log in instead.' });
    }
    const passHash = await hashPassword(credentials.password);
    const { lastInsertRowid } = db
      .prepare('INSERT INTO users (email, pass_hash, created_at) VALUES (?, ?, ?)')
      .run(credentials.email, passHash, Date.now());
    startSession(res, lastInsertRowid);
    return res.status(201).json({ user: toMe(db.prepare('SELECT * FROM users WHERE id = ?').get(lastInsertRowid)) });
  });

  router.post(
    '/login',
    limiter.middleware((req) => `login:${req.ip}:${normalizeEmail(req.body?.email)}`),
    async (req, res) => {
      const email = normalizeEmail(req.body?.email);
      const user = email ? db.prepare('SELECT * FROM users WHERE email = ?').get(email) : null;
      const isValid = await verifyPassword(req.body?.password, user?.pass_hash ?? 'scrypt$00$00');
      if (!user || !isValid) return res.status(401).json({ error: 'Email or password is incorrect.' });
      startSession(res, user.id);
      return res.json({ user: toMe(user) });
    }
  );

  router.post('/logout', (req, res) => {
    deleteSession(db, parseCookies(req.headers.cookie)[SESSION_COOKIE]);
    res.setHeader('Set-Cookie', sessionCookie('', { secure: config.isProd, expiresAt: 0 }));
    return res.status(204).end();
  });

  return router;
};
