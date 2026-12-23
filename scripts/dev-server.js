// Local server with no dependencies. It serves public/ and api/ the way Vercel does.
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.wasm': 'application/wasm',
};

export function startServer(port) {
  const { headers } = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8')).headers[0];
  const server = createServer(async (req, res) => {
    for (const { key, value } of headers) res.setHeader(key, value);
    const path = new URL(req.url, 'http://localhost').pathname;
    const route = path.match(/^\/api\/([a-z]+)$/)?.[1];
    if (route && existsSync(join(root, 'api', `${route}.js`))) {
      const { default: handler } = await import(`../api/${route}.js`);
      return handler(req, res);
    }
    try {
      const file = normalize(path === '/' ? '/index.html' : path);
      const body = await readFile(join(root, 'public', file));
      res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
      res.end(body);
    } catch {
      res.statusCode = 404;
      res.end('Not found');
    }
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
  await startServer(3000);
  console.log('GymScan is running at http://localhost:3000');
}
