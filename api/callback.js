import { exchangeCode } from '../lib/hevy.js';
import { getCookie, redirect, setCookie } from '../lib/http.js';
import { saveSession } from '../lib/session.js';

export default async function handler(req, res) {
  const params = new URL(req.url, 'http://localhost').searchParams;
  const expected = getCookie(req, 'gs_state');
  setCookie(req, res, 'gs_state', '', 0);

  if (!expected || params.get('state') !== expected) return redirect(res, '/?error=login_failed');
  if (params.get('error')) return redirect(res, '/?error=login_declined');
  if (!params.get('code')) return redirect(res, '/?error=login_failed');
  try {
    saveSession(req, res, await exchangeCode(params.get('code')));
    redirect(res, '/');
  } catch (error) {
    redirect(res, `/?error=${error.code === 'not_configured' ? 'not_configured' : 'login_failed'}`);
  }
}
