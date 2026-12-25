import { type App, chartFile, chartTruth, expect, expectClose, type Point, test } from './app.ts';

interface Tick {
  pos: Point;
  value: number;
}
interface PlotTruth {
  axes: { x: { ticks: Tick[] }; y: { ticks: Tick[] } };
  categories: { name: string; center: number }[];
  bars: { series: number; category: number; value: number; rect: { x0: number; y0: number; x1: number; y1: number } }[];
  series: { name: string }[];
  points: { series: number; x: number; y: number; page: Point }[];
}

/** Two labelled ticks, far apart: click each and type its value over the default. */
async function placeAxis(app: App, key: 'value' | 'x' | 'y', ticks: Tick[]) {
  await app.page.locator(`#plot-${key}-place`).click();
  for (const k of [ticks[0], ticks[ticks.length - 1]]) {
    await app.click(k.pos);
    await app.typeFocused(k.value);
  }
}

async function addPoints(app: App, points: Point[]) {
  await app.page.locator('#plot-add-points').click();
  for (const p of points) await app.click(p);
  await app.page.keyboard.press('Escape');
}

test('bar plot: clicked bar tops give the values, one row per axes group', async ({ app, page }) => {
  const truth = await chartTruth<PlotTruth>('bar-simple');
  await app.goto('plot');
  await app.open(chartFile('bar-simple'));
  await placeAxis(app, 'value', truth.axes.y.ticks);
  await expect(page.locator('#plot-axes-state')).toHaveText('calibrated');
  await addPoints(
    app,
    truth.bars.map((b) => ({ x: (b.rect.x0 + b.rect.x1) / 2, y: b.rect.y0 })),
  );
  const names = page.locator('#plot-categories input');
  await expect(names).toHaveCount(truth.categories.length);
  for (const [i, c] of truth.categories.entries()) await names.nth(i).fill(c.name);
  await names.last().blur();

  const wide = await app.csv('#plot-dl-csv');
  expect(wide.slice(1).map((r) => r[0])).toEqual(truth.categories.map((c) => c.name));
  // One page pixel is 0.25.
  expectClose(
    wide.slice(1).map((r) => Number(r[1])),
    truth.bars.map((b) => b.value),
    0.3,
  );
});

test('bar plot: a second click in an axes group moves its point', async ({ app, page }) => {
  const truth = await chartTruth<PlotTruth>('bar-simple');
  const top = (i: number) => ({ x: truth.categories[i].center, y: truth.bars[i].rect.y0 });
  await app.goto('plot');
  await app.open(chartFile('bar-simple'));
  await placeAxis(app, 'value', truth.axes.y.ticks);
  await addPoints(app, [top(0), top(1), top(2)]);
  await expect(page.locator('#plot-data-state')).toHaveText('1 legend group · 3 points');
  await addPoints(app, [{ x: top(1).x + 4, y: 119.6 }]);
  await expect(page.locator('#plot-data-state')).toHaveText('1 legend group · 3 points');
  const rows = await app.csv('#plot-dl-long');
  expectClose([Number(rows[2][2])], [80], 0.3);

  // Delete removes the selected point (the one just moved); undo brings it back.
  await page.keyboard.press('Delete');
  await expect(page.locator('#plot-data-state')).toHaveText('1 legend group · 2 points');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('#plot-data-state')).toHaveText('1 legend group · 3 points');
});

test('scatter plot: a legend group per series, x and y per point', async ({ app, page }) => {
  const truth = await chartTruth<PlotTruth>('scatter-3series');
  await app.goto('plot');
  await app.open(chartFile('scatter-3series'));
  await page.locator('#plot-kind').selectOption('scatter');
  await placeAxis(app, 'x', truth.axes.x.ticks);
  await placeAxis(app, 'y', truth.axes.y.ticks);
  const shown = [0, 1].map((s) => truth.points.filter((p) => p.series === s).slice(0, 4));
  for (const [s, pts] of shown.entries()) {
    await page.locator('#series-add').click();
    await app.fill('#series-name', truth.series[s].name);
    await addPoints(
      app,
      pts.map((p) => p.page),
    );
  }
  const rows = (await app.csv('#plot-dl-long')).slice(1);
  expect(rows.map((r) => r[0])).toEqual(shown.flatMap((pts, s) => pts.map(() => truth.series[s].name)));
  expectClose(
    rows.map((r) => Number(r[1])),
    shown.flat().map((p) => p.x),
    0.03,
  );
  expectClose(
    rows.map((r) => Number(r[2])),
    shown.flat().map((p) => p.y),
    0.4,
  );
});

test('log axes read decades, and a value of 0 on one is refused', async ({ app, page }) => {
  const truth = await chartTruth<PlotTruth>('scatter-log');
  await app.goto('plot');
  await app.open(chartFile('scatter-log'));
  await page.locator('#plot-kind').selectOption('scatter');
  await page.locator('#plot-x-scale').selectOption('log10');
  await page.locator('#plot-y-scale').selectOption('log10');
  await placeAxis(app, 'x', truth.axes.x.ticks);
  await placeAxis(app, 'y', truth.axes.y.ticks);
  const pts = truth.points.slice(0, 5);
  await addPoints(
    app,
    pts.map((p) => p.page),
  );
  const rows = (await app.csv('#plot-dl-long')).slice(1);
  const log = (v: string | number) => Math.log10(Number(v));
  expectClose(
    rows.map((r) => log(r[1])),
    pts.map((p) => log(p.x)),
    0.02,
  );
  expectClose(
    rows.map((r) => log(r[2])),
    pts.map((p) => log(p.y)),
    0.02,
  );

  await page.locator('#plot-x-values input').first().fill('0');
  await page.locator('#plot-x-values input').first().blur();
  await expect(page.locator('#plot-axes-state')).not.toHaveText('calibrated');
  await expect(page.locator('#plot-problem')).toHaveText('A log x axis needs positive values.');
  await expect(page.locator('#plot-dl-csv')).toBeDisabled();
});

test('a typed 0 on the top tick stays 0', async ({ app, page }) => {
  await app.goto('plot');
  await app.open(chartFile('bar-simple'));
  await page.locator('#plot-value-place').click();
  await app.click({ x: 90, y: 40 });
  await app.typeFocused(0);
  await app.click({ x: 90, y: 438 });
  await app.typeFocused(-50);
  const values = page.locator('#plot-value-values input');
  // Low end first.
  await expect(values.nth(0)).toHaveValue('-50');
  await expect(values.nth(1)).toHaveValue('0');
});
