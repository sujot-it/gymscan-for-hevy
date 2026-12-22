import { missingSettings } from '../lib/config.js';
import { endpoint } from '../lib/http.js';
import { readSession } from '../lib/session.js';

export default endpoint('GET', (req) => {
  const missing = missingSettings();
  const session = missing.includes('SESSION_SECRET') ? null : readSession(req);
  return { connected: Boolean(session), username: session?.username ?? null, contact: process.env.CONTACT_EMAIL || null, missing };
});
