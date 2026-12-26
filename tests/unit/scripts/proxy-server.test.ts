import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingMessage, request, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, test } from 'vitest';
import { createProxy } from '../../../scripts/proxy-server.mjs';

// The proxy between a client and a fake OpenRouter, all on this machine.

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});
async function listen(server: Server) {
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

async function setup(answer: (req: IncomingMessage, res: ServerResponse) => void = (_req, res) => res.end('{"ok":1}')) {
  const seen: IncomingMessage[] = [];
  const upstream = await listen(
    createServer((req, res) => {
      seen.push(req);
      answer(req, res);
    }),
  );
  const quiet = { log: () => {}, error: () => {} };
  const port = await listen(createProxy({ key: 'secret', upstream: `http://127.0.0.1:${upstream}`, log: quiet }));
  // node:http, since fetch does not let a caller set Host, Origin or Sec-Fetch-Site.
  const call = (headers: Record<string, string>, { path = '/api/v1/models', method = 'GET', body = '' } = {}) =>
    request({ port, host: '127.0.0.1', path, method, headers: { host: 'localhost:8787', ...headers } }).end(body);
  const status = async (...args: Parameters<typeof call>) => {
    const [res] = (await once(call(...args), 'response')) as [IncomingMessage];
    res.resume();
    return res.statusCode;
  };
  return { call, status, seen };
}

test('local pages and programs are forwarded with the key', async () => {
  const { status, seen } = await setup();
  assert.equal(await status({ origin: 'http://localhost:8010', 'sec-fetch-site': 'same-site' }), 200);
  // The app at 127.0.0.1 calling localhost.
  assert.equal(await status({ origin: 'http://127.0.0.1:8010', 'sec-fetch-site': 'cross-site' }), 200);
  assert.equal(await status({}), 200); // curl
  assert.equal(await status({ 'sec-fetch-site': 'none' }), 200); // typed in the address bar
  assert.deepEqual(
    seen.map((r) => r.headers.authorization),
    Array(4).fill('Bearer secret'),
  );
});

test('requests of other websites never reach OpenRouter', async () => {
  const { status, seen } = await setup();
  assert.equal(await status({ 'sec-fetch-site': 'cross-site' }), 403); // an <img> or a link
  assert.equal(await status({ origin: 'https://example.com' }), 403);
  assert.equal(await status({ origin: 'null' }), 403);
  assert.equal(await status({ host: 'example.com' }), 403);
  assert.equal(await status({}, { path: '/other' }), 404);
  assert.equal(seen.length, 0);
});

test('a page that disconnects also ends the call to OpenRouter', async () => {
  let reached = () => {};
  const asked = new Promise<void>((resolve) => {
    reached = resolve;
  });
  let dropped = () => {};
  const closed = new Promise<void>((resolve) => {
    dropped = resolve;
  });
  const { call } = await setup((_req, res) => {
    res.on('close', dropped);
    reached(); // and never answers
  });
  const req = call(
    { origin: 'http://localhost:8010' },
    { path: '/api/v1/chat/completions', method: 'POST', body: '{}' },
  );
  req.on('error', () => {}); // the socket is destroyed below
  await asked;
  req.destroy();
  await closed; // the test times out if the proxy keeps the call open
});
