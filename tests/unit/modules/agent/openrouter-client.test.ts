import assert from 'node:assert/strict';
import * as sdk from '@openrouter/sdk';
import { afterEach, test, vi } from 'vitest';
import type { ChatRequest, OpenRouterSdk } from '@/shared/types/index.ts';

// agent/openrouter-client.ts is a browser file: its decision client only needs
// fetch and location, stubbed here.
vi.stubGlobal('location', { protocol: 'http:', origin: 'http://localhost:8000' });
const { makeDecisionClient, makeOpenRouterClient } = await import('@/modules/agent/openrouter-client.ts');

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const reply = (status: number, body: unknown) => ({
  ok: status < 400,
  status,
  statusText: String(status),
  json: async () => body,
});

test('makeDecisionClient retries once after a 5xx or a network error', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const answers = { answers: { a: { choice: 'x' } } };
  for (const first of [
    () => reply(502, { error: { message: 'Upstream request failed' } }),
    () => Promise.reject(new TypeError('fetch failed')),
  ]) {
    const calls: unknown[] = [];
    globalThis.fetch = (async (url: unknown) => (
      calls.push(url), calls.length === 1 ? first() : reply(200, answers)
    )) as unknown as typeof fetch;
    const pending = makeDecisionClient({ base: 'http://localhost:8787/api/v1' })({
      model: 'm',
      state: [],
      questions: {},
    });
    await new Promise((r) => setImmediate(r));
    vi.advanceTimersByTime(2000);
    assert.deepEqual(await pending, answers);
    assert.equal(calls.length, 2);
    assert.equal(calls[0], 'http://localhost:8787/api/alpha/decisions');
  }
});

test('makeDecisionClient does not retry a 4xx', async () => {
  let n = 0;
  globalThis.fetch = (async () => (n++, reply(400, { error: { message: 'bad question' } }))) as unknown as typeof fetch;
  await assert.rejects(makeDecisionClient()({ state: [], questions: {} }), /bad question \(400\)/);
  assert.equal(n, 1);
});

test('Stop ends the pause before the decision client tries again', async () => {
  let n = 0;
  globalThis.fetch = (async () => {
    n++;
    return reply(502, {});
  }) as unknown as typeof fetch;
  const stop = new AbortController();
  const pending = makeDecisionClient()({ state: [], questions: {} }, { signal: stop.signal });
  setTimeout(() => stop.abort(), 20);
  const t0 = performance.now();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.ok(performance.now() - t0 < 1000);
  assert.equal(n, 1);
});

// The real SDK, against a server that always fails.
function failingChat() {
  let requests = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (req) => {
    (req as Request).signal?.throwIfAborted();
    requests++;
    return new Response(JSON.stringify({ error: { code: 503, message: 'Overloaded' } }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });
  });
  const client = makeOpenRouterClient(sdk as unknown as OpenRouterSdk, { key: 'k' });
  const chatRequest = { model: 'm', messages: [{ role: 'user', content: 'hi' }] } as unknown as ChatRequest;
  return {
    send: (signal?: AbortSignal) => client.chat.send({ chatRequest }, { signal }),
    requests: () => requests,
  };
}

test('a chat request to a failing server is tried for about 30 s, then fails', async () => {
  vi.useFakeTimers();
  const chat = failingChat();
  let error: Error | null = null;
  void chat.send().catch((err) => {
    error = err;
  });
  await vi.advanceTimersByTimeAsync(20_000);
  assert.equal(error, null);
  assert.ok(chat.requests() > 3);
  await vi.advanceTimersByTimeAsync(20_000);
  assert.match(String(error), /Overloaded/);
  const n = chat.requests();
  await vi.advanceTimersByTimeAsync(600_000);
  assert.equal(chat.requests(), n);
});

test('Stop ends a chat request at once, also between two tries', async () => {
  vi.useFakeTimers();
  const chat = failingChat();
  const stop = new AbortController();
  let error: Error | null = null;
  void chat.send(stop.signal).catch((err) => {
    error = err;
  });
  await vi.advanceTimersByTimeAsync(15_000);
  const n = chat.requests();
  stop.abort();
  await vi.advanceTimersByTimeAsync(0);
  assert.equal((error as Error | null)?.name, 'AbortError');
  await vi.advanceTimersByTimeAsync(600_000);
  assert.equal(chat.requests(), n);
});
