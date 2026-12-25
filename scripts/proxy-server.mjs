// The server of the local OpenRouter proxy (openrouter-proxy.mjs starts it): which requests may use the key, and
// forwarding them with it. Apart from the start-up, so tests can run it against a fake upstream.

import { createServer } from 'node:http';

// /api/alpha/decisions serves decision models such as Jev (agent decision mode).
const ALLOWED_PATHS = /^\/api\/(v1\/|alpha\/decisions$)/;
const ALLOWED_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const ALLOWED_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/** Why a request may not use the key, or null. */
function refusal({ headers }) {
  const { origin } = headers;
  // Only pages served from localhost may use the key. "null" is refused: any
  // website can send it from a sandboxed iframe. (Serve the app with
  // `npm run dev` rather than opening it from disk.)
  if (origin && !ALLOWED_ORIGIN.test(origin)) return 'Origin not allowed.';
  // Local programs send no Origin, but neither does an <img> or a link on a
  // website. Browsers mark those with Sec-Fetch-Site, which pages cannot
  // change. (The app at 127.0.0.1 calling localhost is cross-site too, but
  // its requests have an Origin.)
  if (!origin && headers['sec-fetch-site'] === 'cross-site') return 'Requests from other sites are not allowed.';
  // A site that points its own domain at 127.0.0.1 (DNS rebinding) sends its
  // domain as Host; only localhost names reach the key.
  if (!ALLOWED_HOST.test(headers.host || '')) return 'Host not allowed.';
  return null;
}

/** An HTTP server that forwards OpenRouter API calls to `upstream` with `key`. The caller listens. */
export function createProxy({ key, upstream = 'https://openrouter.ai', log = console }) {
  return createServer(async (req, res) => {
    const { origin } = req.headers;
    const why = refusal(req);
    if (why) return end(res, 403, why);
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || 'content-type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') return end(res, 204);
    const path = new URL(req.url, 'http://x').pathname;
    if (!ALLOWED_PATHS.test(path)) return end(res, 404, 'Only /api/v1/ and /api/alpha/decisions are forwarded.');
    // The page went away (Stop, or a closed tab): drop the call to OpenRouter as well.
    const gone = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) gone.abort();
    });
    try {
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
      const headers = {
        authorization: `Bearer ${key}`,
        'content-type': req.headers['content-type'] || 'application/json',
      };
      for (const h of ['http-referer', 'x-title', 'x-openrouter-title', 'accept'])
        if (req.headers[h]) headers[h] = req.headers[h];
      const up = await fetch(upstream + req.url, { method: req.method, headers, body, signal: gone.signal });
      const answer = Buffer.from(await up.arrayBuffer());
      res.statusCode = up.status;
      res.setHeader('content-type', up.headers.get('content-type') || 'application/json');
      res.end(answer);
      log.log(`${req.method} ${path} → ${up.status}`);
    } catch (err) {
      if (gone.signal.aborted) return log.log(`${req.method} ${path} stopped by the page`);
      log.error(`${req.method} ${path} failed: ${err.message}`);
      end(res, 502, 'Upstream request failed.');
    }
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function end(res, status, message) {
  res.statusCode = status;
  if (message) res.setHeader('content-type', 'application/json');
  res.end(message ? JSON.stringify({ error: { message, code: status } }) : undefined);
}
