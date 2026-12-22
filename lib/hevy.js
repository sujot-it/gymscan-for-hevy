import { AppError } from './http.js';
import { clearSession, readSession, saveSession } from './session.js';

const oauthBase = () => process.env.HEVY_OAUTH_BASE ?? 'https://hevy.com';
const apiBase = () => process.env.HEVY_API_BASE ?? 'https://api.hevyapp.com';

export function authorizeUrl(redirectUri, state) {
  const params = new URLSearchParams({ client_id: clientId(), redirect_uri: redirectUri, state });
  return `${oauthBase()}/oauth/authorize?${params}`;
}

function clientId() {
  if (!process.env.HEVY_CLIENT_ID || !process.env.HEVY_CLIENT_SECRET) throw new AppError(500, 'not_configured');
  return process.env.HEVY_CLIENT_ID;
}

async function request(url, options) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new AppError(502, 'hevy_unreachable');
  }
}

async function requestTokens(params) {
  const response = await request(`${oauthBase()}/api/token`, {
    method: 'POST',
    body: new URLSearchParams({
      ...params,
      client_id: clientId(),
      client_secret: process.env.HEVY_CLIENT_SECRET,
    }),
  });
  if (response.status >= 500 || response.status === 429) throw new AppError(502, 'hevy_unreachable');
  if (!response.ok) throw new AppError(401, 'login_expired');
  const t = await response.json();
  return { access: t.access_token, refresh: t.refresh_token, expires: Date.now() + t.expires_in * 1000, username: t.username };
}

export const exchangeCode = (code) => requestTokens({ grant_type: 'authorization_code', code });

/**
 * Returns a function that calls the Hevy API as the signed-in user.
 * Refresh tokens work once, so the new one is put on the response straight away.
 * The browser sends its requests one at a time, so two refreshes never overlap.
 */
export async function hevyClient(req, res) {
  let session = readSession(req);
  if (!session) throw new AppError(401, 'login_required');

  if (session.expires < Date.now() + 60_000) {
    try {
      const fresh = await requestTokens({ grant_type: 'refresh_token', refresh_token: session.refresh });
      session = { ...fresh, username: session.username };
      saveSession(req, res, session);
    } catch (error) {
      if (error.status === 401) clearSession(req, res);
      throw error;
    }
  }

  return async (method, path, body) => {
    const response = await request(`${apiBase()}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${session.access}`,
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
    });
    if (response.ok) return response.json().catch(() => ({}));
    if (response.status === 401) {
      clearSession(req, res);
      throw new AppError(401, 'login_expired');
    }
    if (response.status === 404) throw new AppError(404, 'routine_not_found');
    if (response.status === 429) throw new AppError(429, 'hevy_rate_limit');
    if (response.status === 403) throw new AppError(403, 'hevy_refused');
    console.error('Hevy API error', method, response.status);
    throw new AppError(502, 'hevy_error');
  };
}
