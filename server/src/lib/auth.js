import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);
const KEY_LENGTH = 64;
const SESSION_DAYS = 30;
export const SESSION_COOKIE = 'ch_session';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const normalizeEmail = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');

export const validateCredentials = ({ email, password }) => {
  if (typeof email !== 'string') return { error: 'Enter a valid email address.' };
  if (typeof password !== 'string') return { error: 'Use at least 8 characters for your password.' };
  const normalized = normalizeEmail(email);
  if (!EMAIL.test(normalized) || normalized.length > 254) return { error: 'Enter a valid email address.' };
  const pass = String(password ?? '');
  if (pass.length < 8) return { error: 'Use at least 8 characters for your password.' };
  if (pass.length > 200) return { error: 'That password is too long.' };
  return { email: normalized, password: pass };
};

export const hashPassword = async (password) => {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, KEY_LENGTH);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
};

export const verifyPassword = async (password, stored) => {
  const [scheme, saltHex, keyHex] = String(stored ?? '').split('$');
  if (scheme !== 'scrypt' || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = await scrypt(String(password ?? ''), Buffer.from(saltHex, 'hex'), expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
};

const hashToken = (token) => createHash('sha256').update(token).digest('hex');

export const createSession = async (db, userId, now = Date.now()) => {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = now + SESSION_DAYS * 86400000;
  await db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', [hashToken(token), userId, expiresAt]);
  return { token, expiresAt };
};

export const findSessionUser = async (db, token, now = Date.now()) => {
  if (!token || typeof token !== 'string' || token.length > 100) return null;
  return db.get('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?', [
    hashToken(token),
    now
  ]);
};

export const purgeExpiredSessions = async (db, now = Date.now()) => (await db.run('DELETE FROM sessions WHERE expires_at <= ?', [now])).changes;

export const deleteSession = async (db, token) => {
  if (token) await db.run('DELETE FROM sessions WHERE token_hash = ?', [hashToken(token)]);
};

export const parseCookies = (header) =>
  Object.fromEntries(
    String(header ?? '')
      .split(';')
      .map((part) => part.trim())
      .filter((part) => part.includes('='))
      .map((part) => {
        const index = part.indexOf('=');
        try {
          return [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
        } catch {
          return [part.slice(0, index), ''];
        }
      })
  );

export const sessionCookie = (token, { secure, expiresAt }) =>
  [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    secure ? 'Secure' : null,
    expiresAt ? `Expires=${new Date(expiresAt).toUTCString()}` : 'Max-Age=0'
  ]
    .filter(Boolean)
    .join('; ');

// Readable by the web app (not HttpOnly) so the login page can mark the method used last time.
// It holds only "email" or "google" and outlives logout on purpose.
export const LAST_LOGIN_COOKIE = 'ch_last_login';
export const LOGIN_METHODS = new Set(['email', 'google']);

export const lastLoginCookie = (method, { secure }) =>
  [`${LAST_LOGIN_COOKIE}=${method}`, 'Path=/', 'SameSite=Lax', secure ? 'Secure' : null, 'Max-Age=31536000'].filter(Boolean).join('; ');
