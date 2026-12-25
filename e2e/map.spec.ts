import { type App, calibrationFile, calibrationTruth, expect, expectClose, test } from './app.ts';

// The viridis fixture read as a map: with 60 px bins, each bin is one of its flat cells.
async function calibrated(app: App) {
  const truth = await calibrationTruth('viridis');
  await app.goto('map');
  await app.open(calibrationFile('viridis'));
  await app.placeGrid(truth.grid);
  await app.placeColorbar(truth);
  await app.page.locator('#sec-map-results summary', { hasText: 'Options' }).click();
  await app.fill('#map-bin', 60);
  return truth;
}

async function addTicks(app: App, axis: 'x' | 'y', ticks: { x: number; y: number; value: number }[]) {
  await app.page.locator(`#axis-${axis}-add`).click();
  for (const k of ticks) {
    await app.click(k);
    await app.typeFocused(k.value);
  }
  await app.page.locator('#mode-done').click();
}

test('bins give the values, with pixel coordinates until the axes are calibrated', async ({ app, page }) => {
  const truth = await calibrated(app);
  const { x0, y0, x1, y1, rows, cols } = truth.grid;
  const values = (t: string[][]) => t.slice(1).flatMap((r) => r.slice(1).map(Number));

  const px = await app.csv('#map-dl-csv');
  expect(px).toHaveLength(rows + 1);
  expect(px[0]).toHaveLength(cols + 1);
  expectClose(values(px), truth.values, 1);
  // Bin centers from the plot's corner.
  expectClose(
    px[0].slice(1).map(Number),
    Array.from({ length: cols }, (_, i) => 30 + 60 * i),
    1.5,
  );

  await addTicks(app, 'x', [
    { x: x0, y: y1, value: 400 },
    { x: x1, y: y1, value: 700 },
  ]);
  await addTicks(app, 'y', [
    { x: x0, y: y1, value: 0 },
    { x: x0, y: y0, value: 9 },
  ]);
  await expect(page.locator('#axes-state')).toHaveText('x, y calibrated');
  const cal = await app.csv('#map-dl-csv');
  expectClose(values(cal), truth.values, 1);
  expectClose(
    cal[0].slice(1).map(Number),
    Array.from({ length: cols }, (_, i) => 412.5 + 25 * i),
    0.7,
  );
  // y grows upwards: the first row is the top one.
  expectClose(
    cal.slice(1).map((r) => Number(r[0])),
    Array.from({ length: rows }, (_, i) => 8.5 - i),
    0.03,
  );
});

test('a log axis reads decades', async ({ app, page }) => {
  const truth = await calibrated(app);
  const { x0, x1, y1, cols } = truth.grid;
  await page.locator('#axis-x-scale').selectOption('log10');
  await addTicks(app, 'x', [
    { x: x0, y: y1, value: 1 },
    { x: x1, y: y1, value: 1000 },
  ]);
  const t = await app.csv('#map-dl-csv');
  expectClose(
    t[0].slice(1).map((v) => Math.log10(Number(v))),
    Array.from({ length: cols }, (_, i) => (3 * (i + 0.5)) / cols),
    0.01,
  );
});

test('a profile reads the values along its line', async ({ app, page }) => {
  const truth = await calibrated(app);
  const { x0, y0, x1, cols } = truth.grid;
  const y = y0 + 30; // the middle of the first row
  await page.locator('#profile-add').click();
  await app.click({ x: x0 + 1, y });
  await app.click({ x: x1 - 1, y });
  const csv = await app.csv('#profile-csv');
  const at = csv[0].indexOf('d_px');
  const val = csv[0].indexOf('value');
  expect(at).toBeGreaterThanOrEqual(0);
  expect(val).toBeGreaterThanOrEqual(0);
  const read = Array.from({ length: cols }, (_, i) => {
    const d = 29 + 60 * i;
    const row = csv.slice(1).reduce((a, b) => (Math.abs(Number(b[at]) - d) < Math.abs(Number(a[at]) - d) ? b : a));
    return Number(row[val]);
  });
  expectClose(read, truth.values.slice(0, cols), 1);
});

test('Map: the bright end of a colorbar placed from the top is clipped high', async ({ app, page }) => {
  const truth = await calibrationTruth('viridis');
  const g = truth.grid;
  await app.goto('map');
  await app.open(calibrationFile('viridis'));
  await app.placeGrid(g);
  await page.locator('#bar-place').click();
  await app.click({ x: 875, y: truth.colorbar.y0 });
  await app.click({ x: 875, y: truth.colorbar.y1 - 1 });
  for (const k of truth.ticks) {
    await app.click({ x: 875, y: k.y });
    await app.typeFocused(k.value);
  }
  await page.locator('#mode-done').click();
  await page.locator('#sec-map-results summary', { hasText: 'Options' }).click();
  await app.fill('#map-bin', 60);
  const [head, ...rows] = await app.csv('#map-dl-long');
  const clipped = (value: number) => rows[truth.values.indexOf(value)][head.indexOf('clipped')];
  // The first cell is 0 and the last 100.
  expect([clipped(0), clipped(100)]).toEqual(['low', 'high']);
});
