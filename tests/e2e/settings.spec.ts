import JSZip from 'jszip';
import { calibrationFile, expect, test } from './app.ts';

const KEY = 'test-key-not-a-real-one';

test('a changed hotkey works at once and after a reload', async ({ app, page }) => {
  await app.goto('heatmap');
  await app.open(calibrationFile('viridis'));
  await page.keyboard.press('Escape'); // the step the app started
  await app.openSettings('hotkeys');
  const row = page.locator('#hotkey-list tr', { hasText: 'Place grid corners or plot area' });
  await row.getByRole('button', { name: /change/i }).click();
  await page.keyboard.press('q');
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-dialog')).not.toBeVisible();
  await page.keyboard.press('q');
  await expect(page.locator('#grid-place')).toHaveAttribute('aria-pressed', 'true');

  await page.reload();
  await app.open(calibrationFile('viridis'));
  await page.keyboard.press('Escape');
  await page.keyboard.press('g');
  await expect(page.locator('#grid-place')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('q');
  await expect(page.locator('#grid-place')).toHaveAttribute('aria-pressed', 'true');
});

test('the API key stays out of the browser storage and of every export unless asked for', async ({ app, page }) => {
  await app.goto('heatmap');
  await app.open(calibrationFile('viridis'));
  await app.openSettings('agent');
  await app.fill('#agent-key', KEY);
  const stored = () => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  expect(await stored()).not.toContain(KEY);

  await page.locator('[data-settings-tab="transfer"]').click();
  const exported = async () => {
    const zip = await JSZip.loadAsync((await app.download('#settings-export')).data);
    return zip.file('settings.json')!.async('string');
  };
  expect(await exported()).not.toContain(KEY);
  await page.locator('#settings-include-key').check();
  expect(await exported()).toContain(KEY);
  await page.keyboard.press('Escape');

  const project = await JSZip.loadAsync((await app.download('#btn-export-zip')).data);
  for (const f of Object.values(project.files)) expect(await f.async('string'), f.name).not.toContain(KEY);

  // Remember is the user's choice, and undoing it takes the key out again.
  await app.openSettings('agent');
  await page.locator('#agent-remember').check();
  await expect.poll(stored).toContain(KEY);
  await page.locator('#agent-remember').uncheck();
  await expect.poll(stored).not.toContain(KEY);
});

test('importing settings without a key does not send the own key to the URL in the file', async ({ app, page }) => {
  await app.goto('heatmap');
  await app.openSettings('agent');
  await app.fill('#agent-key', KEY);
  await page.locator('[data-settings-tab="transfer"]').click();
  await page.locator('#settings-import').setInputFiles({
    name: 'settings.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        schema: 'colordigitizer-settings',
        version: 1,
        agent: { base: 'https://example.com/api/v1', maxSteps: 12 },
      }),
    ),
  });
  await expect(page.getByText('Its API base URL was left out: https://example.com/api/v1')).toBeVisible();
  await page.locator('[data-settings-tab="agent"]').click();
  await expect(page.locator('#agent-steps')).toHaveValue('12');
  await expect(page.locator('#agent-base')).toHaveValue('');
  await expect(page.locator('#agent-key')).toHaveValue(KEY);
});

test('the Apps setting decides what the navigation bar and the landing page show', async ({ app, page }) => {
  const shown = () => page.locator('nav [data-tool-link]:visible').allTextContents();
  await page.goto('index.html');
  expect(await shown()).toEqual(['Heatmap', 'ROI', 'Map']);
  await expect(page.locator('.tool-card:visible')).toHaveCount(3);

  // A link to an app that is off opens it, with its tab, until another app is in use.
  await app.goto('plot');
  await expect(page).toHaveTitle(/Plot/);
  expect(await shown()).toEqual(['Heatmap', 'ROI', 'Map', 'Plot']);
  await app.tool('roi');
  expect(await shown()).toEqual(['Heatmap', 'ROI', 'Map']);

  await app.openSettings('apps');
  await page.locator('#set-app-polar').check();
  await page.locator('#set-app-map').uncheck();
  await page.keyboard.press('Escape');
  expect(await shown()).toEqual(['Heatmap', 'ROI', 'Polar']);
  await page.reload();
  expect(await shown()).toEqual(['Heatmap', 'ROI', 'Polar']);
  await page.goto('index.html');
  await expect(page.locator('.tool-card:visible h2')).toHaveText(['Heatmap', 'ROI', 'Polar']);
  expect(await shown()).toEqual(['Heatmap', 'ROI', 'Polar']);
});
