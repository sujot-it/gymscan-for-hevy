import { randomBytes } from 'node:crypto';
import { authorizeUrl } from '../lib/hevy.js';
import { redirect, redirectUri, setCookie } from '../lib/http.js';

export default function handler(req, res) {
  try {
    const state = randomBytes(24).toString('base64url');
    const url = authorizeUrl(redirectUri(req), state);
    setCookie(req, res, 'gs_state', state, 600);
    redirect(res, url);
  } catch {
    redirect(res, '/?error=not_configured');
  }
}
