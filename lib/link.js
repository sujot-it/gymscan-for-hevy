import { lookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { isPanatta, machineFromUrl } from './panatta.js';

// A QR code can hold any address, so the server opens it carefully: public
// addresses only, standard ports, few redirects, little time, little data.
const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
]) blocked.addSubnet(net, bits, 'ipv4');

export const isPublic = (address) => isIP(address) === 4 && !blocked.check(address, 'ipv4');

// The check runs on the address actually used for the connection.
function publicLookup(host, options, done) {
  lookup(host, { family: 4, all: true }, (error, found) => {
    if (error) return done(error);
    if (!found.length || !found.every((a) => isPublic(a.address))) return done(new Error('address not allowed'));
    return options.all ? done(null, found) : done(null, found[0].address, 4);
  });
}

export function parseLink(text) {
  try {
    const url = new URL(String(text).trim().slice(0, 1000));
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const ok = /^https?:$/.test(url.protocol) && !url.port && !url.username && !isIP(host) && host.includes('.');
    return ok ? url : null;
  } catch { return null; }
}

const MAX_BYTES = 400_000;

function get(url, signal) {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http).get(url, {
      signal, lookup: publicLookup, agent: false,
      headers: { 'User-Agent': 'GymScan/1.0', Accept: 'text/html,application/json', 'Accept-Encoding': 'identity' },
    }, (response) => {
      const chunks = [];
      let size = 0;
      const finish = () => resolve({ status: response.statusCode, location: response.headers.location, body: Buffer.concat(chunks).toString('utf8') });
      response.on('data', (chunk) => {
        chunks.push(chunk);
        size += chunk.length;
        if (size > MAX_BYTES) { finish(); response.destroy(); }
      });
      response.on('end', finish);
      response.on('error', reject);
    });
    request.on('error', reject);
  });
}

const ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
const clean = (text) => (text ?? '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&(?:#(\d{1,6})|(\w+));/g, (all, code, name) => (code && Number(code) < 0x110000 ? String.fromCodePoint(Number(code)) : ENTITIES[name] ?? all))
  .replace(/\s+/g, ' ').trim().slice(0, 300);

function readPage(html) {
  const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map(([tag]) => tag);
  const meta = (name) => metas.find((tag) => new RegExp(`(?:property|name)=["']${name}["']`, 'i').test(tag))?.match(/content=(["'])(.*?)\1/is)?.[2];
  return {
    title: clean(meta('og:title') ?? html.match(/<title[^>]*>(.*?)<\/title>/is)?.[1]),
    heading: clean(html.match(/<h1[^>]*>(.*?)<\/h1>/is)?.[1]),
    description: clean(meta('og:description') ?? meta('description')),
  };
}

const isYouTube = (url) => /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(url.hostname);

/** Follows the link and returns what its page says about itself. Never throws. */
export async function readLink(start, fetchPage = get) {
  let url = start;
  const seen = { address: url.href.slice(0, 500) };
  const known = machineFromUrl(url);
  if (known) return { ...seen, machine: `Panatta ${known}` };
  if (isPanatta(url)) seen.maker = 'Panatta';
  try {
    const signal = AbortSignal.timeout(8_000);
    for (let hop = 0; hop < 6; hop++) {
      if (isYouTube(url)) {
        const { status, body } = await fetchPage(new URL(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url.href)}`), signal);
        if (status !== 200) return seen;
        const video = JSON.parse(body);
        return { ...seen, title: clean(video.title), channel: clean(video.author_name) };
      }
      const page = await fetchPage(url, signal);
      if (page.status >= 300 && page.status < 400 && page.location) {
        url = parseLink(new URL(page.location, url).href);
        if (!url) return seen;
        seen.address = url.href.slice(0, 500);
        continue;
      }
      return page.status === 200 ? { ...seen, ...readPage(page.body) } : seen;
    }
  } catch { /* offline, blocked or too slow: the address alone may still help */ }
  return seen;
}
