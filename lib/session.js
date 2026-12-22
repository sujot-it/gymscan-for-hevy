import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { AppError, getCookie, setCookie } from './http.js';

// There is no database: the Hevy tokens live only in an encrypted,
// HttpOnly cookie in the user's own browser.
const COOKIE = 'gs_session';
const MONTH = 60 * 60 * 24 * 30;

function key() {
  const secret = process.env.SESSION_SECRET ?? '';
  if (secret.length < 32) throw new AppError(500, 'not_configured');
  return createHash('sha256').update(secret).digest();
}

export function seal(data) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function unseal(value) {
  const k = key();
  try {
    const raw = Buffer.from(value, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', k, raw.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
  } catch {
    return null;
  }
}

export const saveSession = (req, res, session) => setCookie(req, res, COOKIE, seal(session), MONTH);
export const clearSession = (req, res) => setCookie(req, res, COOKIE, '', 0);

export function readSession(req) {
  const value = getCookie(req, COOKIE);
  return value ? unseal(value) : null;
}
