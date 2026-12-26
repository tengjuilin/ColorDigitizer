// A scripted OpenRouter for the agent tests: page.route answers in its place, so the real SDK builds and parses the
// requests, and nothing is sent or paid for.
import type { Page } from '@playwright/test';
import { type App, calibrationFile, expect } from './app.ts';

export type Call = [name: string, args: object];
interface ChatBody {
  model: string;
  messages: { role: string; content: unknown; tool_call_id?: string }[];
  tools: { function: { name: string } }[];
}

export const BASE = 'http://localhost:8787/api/v1';

/**
 * Answer each chat request with the next turn's tool calls; the last turn repeats. `before` runs before the answer to
 * request n (from 1), for what a person does while the model thinks.
 */
export async function scriptModel(page: Page, turns: Call[][], before?: (request: number) => Promise<void>) {
  const requests: { body: ChatBody; auth: string | undefined }[] = [];
  await page.route(`${BASE}/**`, async (route) => {
    const req = route.request();
    const headers = { 'access-control-allow-origin': '*' };
    if (!req.url().endsWith('/chat/completions')) return route.fulfill({ json: { data: [] }, headers });
    const calls = turns[Math.min(requests.length, turns.length - 1)];
    requests.push({ body: req.postDataJSON(), auth: req.headers().authorization });
    await before?.(requests.length);
    return route.fulfill({
      headers,
      json: {
        id: `gen-${requests.length}`,
        object: 'chat.completion',
        created: 1,
        model: 'test/model',
        system_fingerprint: null,
        choices: [
          {
            index: 0,
            finish_reason: 'tool_calls',
            logprobs: null,
            message: {
              role: 'assistant',
              content: null,
              tool_calls: calls.map(([name, args], i) => ({
                id: `call-${requests.length}-${i}`,
                type: 'function',
                function: { name, arguments: JSON.stringify(args) },
              })),
            },
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, cost: 0.01 },
      },
    });
  });
  return requests;
}

/** Open a figure and point the agent at the scripted proxy, which needs no key. Agent only: no decision model here. */
export async function openWithProxy(app: App, file: Parameters<App['open']>[0] = calibrationFile('viridis')) {
  await app.goto('heatmap');
  await app.open(file);
  await expect(app.page.locator('#agent-run')).toBeDisabled();
  await app.page.locator('#agent-mode-agent').click();
  await app.openSettings('agent');
  await app.fill('#agent-base', BASE);
  await app.page.keyboard.press('Escape');
}
