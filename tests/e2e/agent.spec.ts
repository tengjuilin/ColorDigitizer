// The Agent card against a scripted OpenRouter (openrouter.ts).
import { calibrationTruth, examplePdf, expect, expectClose, test } from './app.ts';
import { BASE, type Call, openWithProxy, scriptModel } from './openrouter.ts';

test('an agent run calibrates the heatmap through the API, and undo takes its steps back', async ({ app, page }) => {
  const truth = await calibrationTruth('viridis');
  const { x0, y0, x1, y1 } = truth.grid;
  const x = (truth.colorbar.x0 + truth.colorbar.x1) / 2;
  const requests = await scriptModel(page, [
    [
      ['set_grid', { topLeft: { x: x0, y: y0 }, bottomRight: { x: x1, y: y1 } }],
      ['set_colorbar', { start: { x, y: y1 - 2 }, end: { x, y: y0 + 2 } }],
    ],
    truth.ticks.map((k): Call => ['add_tick', { at: { x, y: k.y }, value: k.value }]),
    [['finish', { summary: 'One heatmap extracted.' }]],
  ]);
  await openWithProxy(app);
  await page.locator('#agent-run').click();
  await expect(page.locator('#agent-status')).toContainText('Done');
  await expect(page.locator('#agent-log')).toContainText('One heatmap extracted.');
  await expect(page.locator('#agent-run')).toBeEnabled();

  const table = await app.csv('#dl-csv');
  expectClose(
    table.slice(1).flatMap((r) => r.slice(1).map(Number)),
    truth.values,
    1,
  );

  // Behind a proxy the page has no key to send.
  expect(requests.every((r) => r.auth === 'Bearer proxy')).toBe(true);
  expect(requests[0].body.tools.map((t) => t.function.name)).toEqual(
    expect.arrayContaining(['set_grid', 'set_colorbar', 'finish']),
  );
  // Every tool call got its answer.
  expect(requests[1].body.messages.filter((m) => m.role === 'tool').map((m) => m.tool_call_id)).toEqual([
    'call-1-0',
    'call-1-1',
  ]);
  // The cost shown is the sum of the requests.
  await expect(page.locator('#agent-status')).toContainText(`$${(requests.length * 0.01).toFixed(2)}`);

  for (let i = 0; i < 5; i++) await page.locator('#btn-undo').click();
  await expect(page.locator('#grid-state')).toHaveText('not placed');
});

test('Stop ends the run and leaves the app usable', async ({ app, page }) => {
  let asked = 0;
  await page.route(`${BASE}/**`, (route) => {
    if (route.request().url().endsWith('/chat/completions')) asked++;
    // Never answered.
  });
  await openWithProxy(app);
  await page.locator('#agent-run').click();
  await expect.poll(() => asked).toBe(1);
  await page.locator('#agent-stop').click();
  await expect(page.locator('#agent-status')).toContainText('Stopped');
  await expect(page.locator('#agent-run')).toBeEnabled();
  await page.keyboard.press('g');
  await expect(page.locator('#grid-place')).toHaveAttribute('aria-pressed', 'true');
  expect(asked).toBe(1);
});

test('a run ends at Max. steps', async ({ app, page }) => {
  const requests = await scriptModel(page, [[['get_state', {}]]]);
  await openWithProxy(app);
  await app.openSettings('agent');
  await app.fill('#agent-steps', 5);
  await page.keyboard.press('Escape');
  await page.locator('#agent-run').click();
  // Cut off, so not "Done".
  await expect(page.locator('#agent-status')).toContainText('Stopped');
  await expect(page.locator('#agent-badge')).toHaveText('off');
  await expect(page.locator('#agent-log')).toContainText('Stopped after 5 steps');
  expect(requests).toHaveLength(5);
});

test.describe('a refused request', () => {
  test.use({ allowedErrors: [/./] });

  test('is reported, and the next run can start', async ({ app, page }) => {
    await page.route(`${BASE}/**`, (route) =>
      route.fulfill({
        status: 401,
        headers: { 'access-control-allow-origin': '*' },
        json: { error: { code: 401, message: 'No auth credentials found' } },
      }),
    );
    await openWithProxy(app);
    await page.locator('#agent-run').click();
    await expect(page.locator('#agent-status')).toContainText('Failed');
    await expect(page.locator('#agent-log')).toContainText('The API key was rejected (401)');
    await expect(page.locator('#agent-run')).toBeEnabled();
  });
});

const finish: Call = ['finish', { summary: 'Finished.' }];

test('flipping the page during a run does not send its steps to another panel', async ({ app, page }) => {
  const requests = await scriptModel(
    page,
    [
      [['set_grid', { topLeft: { x: 200, y: 200 }, bottomRight: { x: 500, y: 500 } }]],
      [['set_colorbar', { start: { x: 550, y: 480 }, end: { x: 550, y: 220 }, snap: false }]],
      [finish],
    ],
    async (n) => {
      if (n !== 2) return;
      await page.locator('#page-next').click();
      await expect(page.locator('#panel-page-note')).toHaveText('on page 2');
    },
  );
  await openWithProxy(app, examplePdf);
  await page.locator('#agent-run').click();
  await expect(page.locator('#agent-status')).toContainText('Done');
  expect(requests.length).toBeGreaterThan(2);
  const withBar = await page.evaluate(async () => {
    const r = (await window.colordigitizer!.run('get_state')) as unknown as {
      result: { panels: { page: number; colorbar: { start: unknown } }[] };
    };
    return r.result.panels.filter((p) => p.colorbar.start).map((p) => p.page);
  });
  expect(withBar).toEqual([1]);
});

test('coordinates read before a change of resolution are not used after it', async ({ app, page }) => {
  const place = (x: number): Call => ['set_colorbar', { start: { x, y: 480 }, end: { x, y: 220 }, snap: false }];
  const requests = await scriptModel(page, [[['view_page', {}]], [place(550)], [place(300)], [finish]], async (n) => {
    if (n === 2) await page.locator('#scale-select').selectOption('2');
  });
  await openWithProxy(app, examplePdf);
  await page.locator('#agent-run').click();
  await expect(page.locator('#agent-status')).toContainText('Done');
  const answer = (id: string) =>
    String(requests.at(-1)!.body.messages.find((m) => m.role === 'tool' && m.tool_call_id === id)?.content);
  expect(answer('call-2-0')).toContain('re-rendered');
  expect(answer('call-3-0')).toContain('"ok":true');
  const start = await page.evaluate(async () => {
    const r = (await window.colordigitizer!.run('get_state')) as unknown as {
      result: { panels: { colorbar: { start: { x: number } } }[] };
    };
    return r.result.panels[0].colorbar.start.x;
  });
  expect(start).toBe(300);
});

test('Read labels with AI can be stopped while the server does not answer', async ({ app, page }) => {
  const truth = await calibrationTruth('viridis');
  let asked = 0;
  await page.route(`${BASE}/**`, (route) => {
    if (route.request().url().endsWith('/chat/completions')) asked++;
    // Never answered.
  });
  await openWithProxy(app);
  await app.placeGrid(truth.grid);
  await page.locator('#sec-grid summary', { hasText: 'Row and column labels' }).click();
  await page.locator('#grid-read-labels').click();
  await expect.poll(() => asked).toBe(1);
  await expect(page.locator('#grid-read-labels')).toBeHidden();
  await page.locator('#grid-read-labels-stop').click();
  await expect(page.locator('#grid-read-labels-hint')).toHaveText('Stopped.');
  await expect(page.locator('#grid-read-labels')).toBeEnabled();
  await expect(page.locator('#grid-read-labels-stop')).toBeHidden();
});

test('Stop also ends the tool calls left in the turn', async ({ app, page }) => {
  await scriptModel(page, [
    [
      ['set_grid', { topLeft: { x: 80, y: 60 }, bottomRight: { x: 800, y: 600 } }],
      ...['a', 'b', 'c', 'd', 'e'].map((name): Call => ['rename_panel', { name }]),
      ['rename_panel', { name: 'after Stop' }],
    ],
    [finish],
  ]);
  await openWithProxy(app);
  // Stop as soon as the grid is placed, by the first of the seven calls.
  await page.evaluate(() => {
    const badge = document.querySelector('#grid-state')!;
    const seen = new MutationObserver(() => {
      if (badge.textContent === 'not placed') return;
      seen.disconnect();
      document.querySelector<HTMLButtonElement>('#agent-stop')!.click();
    });
    seen.observe(badge, { childList: true, characterData: true, subtree: true });
  });
  await page.locator('#agent-run').click();
  await expect(page.locator('#agent-status')).toContainText('Stopped');
  await expect(page.locator('#panel-name')).not.toHaveValue('after Stop');
});

test('Redo runs the agent of the rejected panel, whatever tool is shown', async ({ app, page }) => {
  const truth = await calibrationTruth('viridis');
  const requests = await scriptModel(page, [[['rename_panel', { name: 'redone' }]], [finish]]);
  await openWithProxy(app);
  await app.placeGrid(truth.grid);
  await app.placeColorbar(truth);
  await page.evaluate(() => window.colordigitizer!.run('set_review', { status: 'rejected', source: 'human' }));
  // Another panel is the active one: the redo must start on the rejected one.
  await page.locator('#panel-add').click();
  await app.tool('plot');
  await page.getByRole('button', { name: 'Redo with agent' }).click();
  await expect(page.locator('#agent-status')).toContainText('Done');
  // The heatmap agent has set_colorbar; the Plot agent has not.
  expect(requests[0].body.tools.map((t) => t.function.name)).toContain('set_colorbar');
  await expect(page.locator('#panel-name')).toHaveValue('redone');
  await expect(page.locator('#grid-state')).not.toHaveText('not placed');
});

test.describe('a server that keeps failing', () => {
  test.use({ allowedErrors: [/./] });

  test('Stop ends the run at once, also between two tries', async ({ app, page }) => {
    let asked = 0;
    await page.route(`${BASE}/**`, (route) => {
      if (route.request().url().endsWith('/chat/completions')) asked++;
      return route.fulfill({
        status: 503,
        // The SDK waits as long as the server says, up to its own limit.
        headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': '*', 'retry-after': '8' },
        json: { error: { code: 503, message: 'Overloaded' } },
      });
    });
    await openWithProxy(app);
    await page.locator('#agent-run').click();
    await expect.poll(() => asked).toBe(1);
    await page.locator('#agent-stop').click();
    await expect(page.locator('#agent-status')).toContainText('Stopped', { timeout: 2000 });
    await expect(page.locator('#agent-run')).toBeEnabled();
  });
});
