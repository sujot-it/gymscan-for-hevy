export class AppError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export const isHttps = (req) =>
  (req.headers['x-forwarded-proto'] ?? 'http').split(',')[0].trim() === 'https';

export const origin = (req) =>
  `${isHttps(req) ? 'https' : 'http'}://${req.headers['x-forwarded-host'] ?? req.headers.host}`;

export const redirectUri = (req) => `${origin(req)}/api/callback`;

export function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export function redirect(res, url) {
  res.statusCode = 302;
  res.setHeader('Location', url);
  res.setHeader('Cache-Control', 'no-store');
  res.end();
}

export function getCookie(req, name) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** Replaces any cookie of the same name already queued on this response. */
export function setCookie(req, res, name, value, maxAge) {
  const queued = [res.getHeader('Set-Cookie') ?? []].flat().filter((c) => !c.startsWith(`${name}=`));
  const secure = isHttps(req) ? '; Secure' : '';
  res.setHeader('Set-Cookie', [
    ...queued,
    `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`,
  ]);
}

const MAX_BODY = 4_000_000;

export async function readJson(req) {
  try {
    // Vercel has already parsed the body; the local server has not.
    if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body) : req.body ?? {};
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw new AppError(413, 'photo_too_large');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(400, 'bad_request');
  }
}

/** Wraps a JSON endpoint: checks the method, blocks cross-site writes, formats errors. */
export function endpoint(method, handler) {
  return async (req, res) => {
    try {
      if (req.method !== method) throw new AppError(405, 'method_not_allowed');
      if (method !== 'GET' && req.headers.origin !== origin(req)) throw new AppError(403, 'bad_origin');
      sendJson(res, 200, await handler(req, res));
    } catch (error) {
      if (!(error instanceof AppError)) console.error('Unexpected error:', error?.name, error?.message);
      sendJson(res, error.status ?? 500, { error: error.code ?? 'unexpected' });
    }
  };
}
