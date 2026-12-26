import JSZip from 'jszip';
import {
  type App,
  calibrationFile,
  calibrationTruth,
  chartFile,
  examplePdf,
  expect,
  expectClose,
  pdfFile,
  test,
} from './app.ts';

test('the landing page leads to every tool', async ({ app, page }) => {
  // Plot and Polar are off by default; this turns them on in Settings.
  await app.goto('heatmap');
  await app.tool('plot');
  await app.tool('polar');
  for (const [name, tool] of [
    ['Heatmap', 'heatmap'],
    ['ROI', 'roi'],
    ['Map', 'map'],
    ['Plot', 'plot'],
    ['Polar', 'polar'],
  ]) {
    await page.goto('index.html');
    await page.locator('.tool-card', { has: page.getByRole('heading', { name, exact: true }) }).click();
    await expect(page).toHaveURL(new RegExp(`extract\\.html#${tool}$`));
    await expect(page.locator('#dropzone')).toBeVisible();
    await expect(page.locator('[role=alert]')).toHaveCount(0);
  }
});

test('the example buttons open their files', async ({ app, page }) => {
  await app.goto('heatmap');
  await page.getByRole('button', { name: 'Example image (jet)' }).click();
  await expect(page.locator('#source-label')).toHaveText('example-jet.png');
  await expect(page.locator('#source-info')).toHaveText('960 × 660 px');
  await app.goto('heatmap');
  await page.reload();
  await page.getByRole('button', { name: 'Example PDF' }).click();
  await expect(page.locator('#source-label')).toHaveText('example.pdf');
  await expect(page.locator('#page-count')).toHaveText('of 16');
});

test('hotkeys start a step, but not while typing', async ({ app, page }) => {
  await app.goto('heatmap');
  await app.open(calibrationFile('viridis'));
  await page.keyboard.press('Escape'); // the step the app started
  await page.keyboard.press('g');
  await expect(page.locator('#grid-place')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('#grid-place')).toHaveAttribute('aria-pressed', 'false');

  await page.locator('#panel-name').fill('');
  await page.locator('#panel-name').pressSequentially('bag');
  await expect(page.locator('#panel-name')).toHaveValue('bag');
  await expect(page.locator('#grid-place')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#bar-place')).toHaveAttribute('aria-pressed', 'false');
});

test('panels keep their own calibration', async ({ app, page }) => {
  const truth = await calibrationTruth('viridis');
  await app.goto('heatmap');
  await app.open(calibrationFile('viridis'));
  await app.placeGrid(truth.grid);
  await page.locator('#panel-add').click();
  await app.fill('#panel-name', 'Second');
  await expect(page.locator('#grid-state')).toHaveText('not placed');
  const chips = page.locator('#panel-list button');
  await expect(chips).toHaveCount(2);
  await chips.first().click();
  await expect(page.locator('#grid-state')).toHaveText('9 × 12');

  page.once('dialog', (d) => d.accept());
  await page.locator('#panel-delete').click();
  await expect(chips).toHaveCount(1);
  await expect(page.locator('#panel-name')).toHaveValue('Second');
  await page.locator('#btn-undo').click();
  await expect(chips).toHaveCount(2);
});

test('PDF: panels stay on their page, and a new resolution moves them along', async ({ app, page }) => {
  await app.goto('heatmap');
  await app.open(examplePdf);
  await page.locator('#page-next').click();
  await expect(page.locator('#page-input')).toHaveValue('2');
  await expect(page.locator('#page-prev')).toBeEnabled();
  await app.startPlacing('#grid-place');
  await app.click({ x: 200, y: 200 });
  await app.click({ x: 800, y: 600 });
  await app.fill('#panel-name', 'On page two');

  await app.fill('#page-input', 5);
  await expect(page.locator('#other-pages')).toContainText('Page 2: On page two');
  await expect(page.locator('#grid-state')).toHaveText('not placed');
  await page.locator('#other-pages button').click();
  await expect(page.locator('#page-input')).toHaveValue('2');
  await expect(page.locator('#panel-name')).toHaveValue('On page two');

  const corners = () =>
    page.evaluate(async () => {
      const r = (await window.colordigitizer!.run('get_state')) as unknown as {
        result: { panels: { grid: { corners: { x: number; y: number }[] | null } }[] };
      };
      return r.result.panels.find((p) => p.grid.corners)!.grid.corners!;
    });
  const before = await corners();
  const width = Number.parseInt((await page.locator('#source-info').textContent())!, 10);
  await page.locator('#scale-select').selectOption('2');
  await expect(page.locator('#source-info')).not.toContainText(`${width} ×`);
  const after = await corners();
  // 216 → 144 dpi.
  expect(after[2].x / before[2].x).toBeCloseTo(2 / 3, 3);
  expect(after[2].y / before[2].y).toBeCloseTo(2 / 3, 3);
});

test('quick page flips end on the page that was asked for', async ({ app, page }) => {
  await app.goto('heatmap');
  await app.open(examplePdf);
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await expect(page.locator('#page-input')).toHaveValue('5');
  await expect(page.locator('#panel-page-note')).toHaveText('on page 5');
});

test('a page looked at long ago is shown again, and panels of other pages keep their results', async ({
  app,
  page,
}) => {
  await app.goto('heatmap');
  await app.open(examplePdf);
  // The share of color values of the picture that differ from the one kept as `name`; without one, it is kept.
  const differs = (name: string) =>
    page.locator('#viewer canvas.viewer-canvas').evaluate((el, key) => {
      const c = el as HTMLCanvasElement;
      const now = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      const kept = window as unknown as Record<string, Uint8ClampedArray>;
      const then = (kept[key] ??= now);
      let n = then.length === now.length ? 0 : now.length;
      for (let k = 0; k < now.length; k++) if (now[k] !== then[k]) n++;
      return n / now.length;
    }, name);
  const flip = async (n: number) => {
    await app.fill('#page-input', n);
    await expect(page.locator('#panel-page-note')).toHaveText(`on page ${n}`);
    await page.locator('#zoom-fit').click();
    await page.mouse.move(5, 5);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  };
  await flip(2);
  await app.startPlacing('#grid-place');
  await app.click({ x: 200, y: 200 });
  await app.click({ x: 800, y: 600 });
  const errorOfPage2 = () =>
    page.evaluate(async () => {
      const r = (await window.colordigitizer!.run('get_state')) as unknown as { result: unknown };
      return JSON.stringify(r.result).includes('is not rendered yet');
    });
  await flip(3);
  await differs('page3');
  for (const n of [4, 5, 6, 7, 8]) await flip(n);
  expect(await differs('page3')).toBeGreaterThan(0.02);
  expect(await errorOfPage2()).toBe(false);
  await flip(3);
  // pdf.js does not render a page twice the same: about 0.02% of the values differ a little.
  expect(await differs('page3')).toBeLessThan(0.001);
});

const A4: [number, number] = [595, 842];
const A2: [number, number] = [1191, 1684];

const pageSize = async (app: App) => {
  const m = /(\d+) × (\d+)/.exec((await app.page.locator('#source-info').textContent())!)!;
  return { w: Number(m[1]), h: Number(m[2]) };
};
/** The bottom-right corner of the grid on a page. */
const gridCorner = (app: App, page: number) =>
  app.page.evaluate(async (n) => {
    const r = (await window.colordigitizer!.run('get_state')) as unknown as {
      result: { panels: { page: number; grid: { corners: { x: number; y: number }[] | null } }[] };
    };
    return r.result.panels.find((p) => p.page === n && p.grid.corners)!.grid.corners![2];
  }, page);

test('a new resolution keeps the grids in place, also on a page larger than the canvas limit', async ({
  app,
  page,
}) => {
  await app.goto('heatmap');
  await app.open(pdfFile('mixed.pdf', [A4, A2]));
  await page.locator('#scale-select').selectOption('4');
  await expect(page.locator('#source-info')).toHaveText('2380 × 3368 px');
  const placeHalf = async () => {
    const { w, h } = await pageSize(app);
    await app.startPlacing('#grid-place');
    await app.click({ x: w * 0.25, y: h * 0.25 });
    await app.click({ x: w * 0.5, y: h * 0.5 });
    return w;
  };
  const w1 = await placeHalf();
  await page.locator('#page-next').click();
  await expect(page.locator('#panel-page-note')).toHaveText('on page 2');
  const w2 = await placeHalf(); // capped below 4×
  const shares = async (a: number, b: number) => [(await gridCorner(app, 1)).x / a, (await gridCorner(app, 2)).x / b];
  expectClose(await shares(w1, w2), [0.5, 0.5], 0.01);

  await page.locator('#scale-select').selectOption('2');
  await expect(page.locator('#source-info')).toHaveText('2382 × 3368 px');
  expectClose(await shares(1190, 2382), [0.5, 0.5], 0.01);
  // The undo steps moved along.
  await page.locator('#btn-undo').click();
  await page.locator('#btn-redo').click();
  expectClose(await shares(1190, 2382), [0.5, 0.5], 0.01);

  // Back at 4×, page 1 has the full resolution although page 2 cannot.
  await page.locator('#scale-select').selectOption('4');
  await expect(page.locator('#source-info')).toContainText(`${w2} × `);
  await page.locator('#page-prev').click();
  await expect(page.locator('#source-info')).toHaveText('2380 × 3368 px');
  expectClose(await shares(2380, w2), [0.5, 0.5], 0.01);
});

test('a resolution change between two clicks moves the first one along', async ({ app, page }) => {
  await app.goto('heatmap');
  await app.open(pdfFile('a4.pdf', [A4]));
  await app.startPlacing('#grid-place');
  await app.click({ x: 300, y: 300 });
  await page.locator('#scale-select').selectOption('2');
  await expect(page.locator('#source-info')).toHaveText('1190 × 1684 px');
  await app.click({ x: 400, y: 400 });
  expectClose(
    await page.evaluate(async () => {
      const r = (await window.colordigitizer!.run('get_state')) as unknown as {
        result: { panels: { grid: { corners: { x: number }[] } }[] };
      };
      return r.result.panels[0].grid.corners.slice(0, 2).map((c) => c.x);
    }),
    [200, 400],
    1.5,
  );
});

test('flipping the page during the re-render of a chart tool shows the right page', async ({ app, page }) => {
  await app.goto('heatmap');
  // Page 1 is upright and page 2 lies on its side.
  await app.open(pdfFile('turned.pdf', [A4, [842, 595]]));
  await page.locator('#page-next').click();
  await expect(page.locator('#panel-page-note')).toHaveText('on page 2');
  await page.locator('#page-prev').click();
  await expect(page.locator('#panel-page-note')).toHaveText('on page 1');
  await page.evaluate(async () => {
    const changed = new Promise((ok) => window.addEventListener('hashchange', ok, { once: true }));
    location.hash = '#plot';
    await changed;
    document.querySelector<HTMLButtonElement>('#page-next')!.click();
  });
  await expect(page.locator('#panel-page-note')).toHaveText('on page 2');
  await expect(page.locator('#status-msg')).toHaveText('');
  await page.waitForTimeout(1500);
  const { w, h } = await pageSize(app);
  expect(w, 'page 2 is wider than high').toBeGreaterThan(h);
});

test('the file opened last wins, also when an earlier one loads slower', async ({ app, page }) => {
  await app.goto('heatmap');
  const input = page.locator('#file-input');
  await input.setInputFiles(examplePdf);
  await input.setInputFiles(chartFile('bar-simple'));
  await page.waitForTimeout(3000);
  await expect(page.locator('#source-label')).toHaveText('bar-simple.png');
});

test.describe('a project zip with a broken page image', () => {
  test.use({ allowedErrors: [/./] });

  test('leaves the open PDF usable', async ({ app, page }) => {
    await app.goto('heatmap');
    await app.open(calibrationFile('viridis'));
    const zip = await JSZip.loadAsync((await app.download('#btn-export-zip')).data);
    zip.file('source/page-1.png', 'broken');
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await app.open(examplePdf);
    await page.locator('#file-input').setInputFiles({ name: 'broken.zip', mimeType: 'application/zip', buffer });
    await expect(page.locator('#toast')).toContainText('Could not open broken.zip');
    await page.locator('#page-next').click();
    await expect(page.locator('#panel-page-note')).toHaveText('on page 2');
  });
});

test('a transparent background is white paper', async ({ app, page }) => {
  await app.goto('heatmap');
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [200, 100];
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(100, 0, 100, 100);
    return c.toDataURL('image/png').split(',')[1];
  });
  await app.open({ name: 'clear.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  // The zip holds the page as the finders read it.
  const zip = await JSZip.loadAsync((await app.download('#btn-export-zip')).data);
  const { source } = JSON.parse(await zip.file('project.json')!.async('string'));
  const saved = await zip.file(source.pageImage)!.async('base64');
  const pixels = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    [c.width, c.height] = [img.width, img.height];
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    return [10, 150].map((x) => [...ctx.getImageData(x, 50, 1, 1).data]);
  }, saved);
  expect(pixels).toEqual([
    [255, 255, 255, 255],
    [255, 0, 0, 255],
  ]);
});

test('Space presses a focused button, and pans over the figure', async ({ app, page }) => {
  await app.goto('heatmap');
  await app.open(calibrationFile('viridis'));
  const place = page.locator('#grid-place');
  await page.locator('#panel-add').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#panel-list button')).toHaveCount(2);

  // Clicked with the mouse, the button keeps the focus: Space over the figure pans and does not press it again.
  const p = await app.at({ x: 300, y: 200 });
  await place.click();
  await expect(place).toBeFocused();
  const canvas = page.locator('#viewer canvas').first();
  await page.mouse.move(p.x, p.y);
  await page.keyboard.down('Space');
  await expect(canvas).toHaveClass(/grab/);
  await page.mouse.down();
  await page.mouse.move(p.x + 50, p.y + 30, { steps: 3 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  await expect(canvas).not.toHaveClass(/grab/);
  await expect(place).toHaveAttribute('aria-pressed', 'true');
  // Focused without the mouse, the same button is pressed, wherever the pointer is.
  await place.focus();
  await page.keyboard.press('Space');
  await expect(place).toHaveAttribute('aria-pressed', 'false');

  // In a dialog Space belongs to its buttons.
  await page.locator('#btn-settings').click();
  const tab = page.locator('[data-settings-tab]').nth(1);
  await tab.focus();
  await page.keyboard.press('Space');
  await expect(tab).toHaveAttribute('aria-current', 'page');
});

test.describe('open_url of the agent API', () => {
  test.use({ allowedErrors: [/./] });
  test('fails when the file is unreadable or declined', async ({ app, page }) => {
    const truth = await calibrationTruth('viridis');
    await app.goto('heatmap');
    await app.open(calibrationFile('viridis'));
    const openUrl = (url: string) =>
      page.evaluate(async (u) => {
        const r = (await window.colordigitizer!.run('open_url', { url: u })) as { ok: boolean; error?: string };
        return r.ok ? 'ok' : r.error;
      }, url);
    expect(await openUrl('data:image/png;base64,AAAA')).toContain('Could not open download.png');
    await app.placeGrid(truth.grid);
    page.once('dialog', (d) => d.dismiss());
    expect(await openUrl('examples/example-jet.png')).toContain('Could not open example-jet.png');
    await expect(page.locator('#source-label')).toHaveText('viridis.png');
    page.once('dialog', (d) => d.accept());
    expect(await openUrl('examples/example-jet.png')).toBe('ok');
    await expect(page.locator('#source-label')).toHaveText('example-jet.png');
  });
});
