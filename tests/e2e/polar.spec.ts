import { type App, chartFile, chartTruth, expect, expectClose, type Point, test } from './app.ts';

interface PieTruth {
  polar: {
    center: Point;
    radius: number;
    rings: { total: number }[];
    slices: { name: string; value: number; percent: number; startPage: Point }[];
  };
}
interface PolarScatterTruth {
  polar: {
    center: Point;
    angleTicks: { value: number; pos: Point }[];
    radial: { ticks: { value: number; pos: Point }[] };
    points: { theta: number; r: number; page: Point }[];
  };
}

for (const name of ['pie', 'donut'])
  test(`${name}: one click finds the circle, Detect slices the shares`, async ({ app, page }) => {
    const { polar } = await chartTruth<PieTruth>(name);
    await app.goto('polar');
    await app.open(chartFile(name));
    await page.locator('#polar-center-place').click();
    // A rough click: it snaps onto the circle.
    await app.click({ x: polar.center.x + 6, y: polar.center.y - 5 });
    await expect(page.locator('#polar-chart-state')).toHaveText('calibrated');
    expectClose([Number(await page.locator('#polar-outer-radius').inputValue())], [polar.radius], 1.5);

    await page.locator('#polar-detect').click();
    await expect(page.locator('#polar-data-state')).toHaveText(`${polar.slices.length} slices`);
    await page.locator('#polar-slices input').first().fill(polar.slices[0].name);
    await app.fill('#polar-ring-total', polar.rings[0].total);

    const [head, ...rows] = await app.csv('#polar-dl-csv');
    const col = (n: string) => rows.map((r) => Number(r[head.indexOf(n)]));
    expect(rows[0][head.indexOf('name')]).toBe(polar.slices[0].name);
    expectClose(
      col('percent'),
      polar.slices.map((s) => s.percent),
      0.2,
    );
    expectClose(
      col('value'),
      polar.slices.map((s) => s.value),
      0.25,
    );
    expectClose([col('percent').reduce((a, b) => a + b, 0)], [100], 0.001);
  });

test('pie: a boundary can be deleted and added again', async ({ app, page }) => {
  const { polar } = await chartTruth<PieTruth>('pie');
  await app.goto('polar');
  await app.open(chartFile('pie'));
  await page.locator('#polar-center-place').click();
  await app.click(polar.center);
  await page.locator('#polar-detect').click();
  const n = polar.slices.length;
  await expect(page.locator('#polar-data-state')).toHaveText(`${n} slices`);

  await app.click(polar.slices[1].startPage);
  await page.keyboard.press('Delete');
  await expect(page.locator('#polar-data-state')).toHaveText(`${n - 1} slices`);
  await page.locator('#polar-boundary-add').click();
  await app.click(polar.slices[1].startPage);
  await page.keyboard.press('Escape');
  const [head, ...rows] = await app.csv('#polar-dl-csv');
  expectClose(
    rows.map((r) => Number(r[head.indexOf('percent')])),
    polar.slices.map((s) => s.percent),
    0.4,
  );
});

test('polar scatter: angle and radius of each point', async ({ app, page }) => {
  const { polar } = await chartTruth<PolarScatterTruth>('polar-scatter');
  await app.goto('polar');
  await app.open(chartFile('polar-scatter'));
  await page.locator('#polar-kind').selectOption('polar-scatter');
  await page.locator('#polar-center-place').click();
  await app.click(polar.center);

  const byValue = (ticks: { value: number; pos: Point }[], v: number) => ticks.find((k) => k.value === v)!;
  await page.locator('#polar-radius-place').click();
  for (const k of [byValue(polar.radial.ticks, 0.25), byValue(polar.radial.ticks, 0.75)]) {
    await app.click(k.pos);
    await app.typeFocused(k.value);
  }
  await page.locator('#polar-angle-place').click();
  for (const k of [byValue(polar.angleTicks, 0), byValue(polar.angleTicks, 90)]) {
    await app.click(k.pos);
    await app.typeFocused(k.value);
  }
  await expect(page.locator('#polar-chart-state')).toHaveText('calibrated');

  const pts = polar.points.slice(0, 5);
  await page.locator('#polar-add-points').click();
  for (const p of pts) await app.click(p.page);
  await page.keyboard.press('Escape');
  const [head, ...rows] = await app.csv('#polar-dl-csv');
  expect(head).toEqual(['series', 'theta_deg', 'r']);
  expectClose(
    rows.map((r) => Number(r[2])),
    pts.map((p) => p.r),
    0.02,
  );
  // Angles compare around the circle.
  expectClose(
    rows.map((r, i) => ((Number(r[1]) - pts[i].theta + 540) % 360) - 180),
    pts.map(() => 0),
    1.5,
  );
});

test.describe('polar scatter with hand-placed ticks', () => {
  const center = { x: 315, y: 260 };
  const on = (deg: number, r = 150) => ({
    x: center.x + r * Math.cos((deg * Math.PI) / 180),
    y: center.y - r * Math.sin((deg * Math.PI) / 180),
  });
  async function scatter(app: App, angles: number[], point: number) {
    const { page } = app;
    await app.goto('polar');
    await app.open(chartFile('polar-scatter'));
    await page.locator('#polar-kind').selectOption('polar-scatter');
    await page.locator('#polar-center-place').click();
    await app.click(center);
    await page.locator('#polar-radius-place').click();
    for (const r of [50, 100]) {
      await app.click(on(0, r));
      await app.typeFocused(r);
    }
    await page.locator('#polar-angle-place').click();
    for (const a of angles) {
      await app.click(on(a));
      await app.typeFocused(a);
    }
    await page.locator('#polar-add-points').click();
    await app.click(on(point, 120));
    await page.keyboard.press('Escape');
  }
  const theta = async (app: App) => Number((await app.csv('#polar-dl-csv'))[1][1]);

  test('angles stay within one turn', async ({ app }) => {
    await scatter(app, [90, 180], 45);
    expectClose([await theta(app)], [45], 1.5);
  });

  test('switching to Pie and back keeps the angles', async ({ app, page }) => {
    await scatter(app, [0, 180], 45);
    expectClose([await theta(app)], [45], 1.5);
    await page.locator('#polar-kind').selectOption('pie');
    await page.locator('#polar-kind').selectOption('polar-scatter');
    expectClose([await theta(app)], [45], 1.5);
  });

  test('Delete does not reach a point that the pie does not show', async ({ app, page }) => {
    await scatter(app, [0, 90], 45);
    await app.click(on(45, 120)); // select it
    await page.locator('#polar-kind').selectOption('pie');
    await page.keyboard.press('Escape'); // leaves the select, which takes the keys
    await page.keyboard.press('Delete');
    await page.locator('#polar-kind').selectOption('polar-scatter');
    expect(await app.csv('#polar-dl-csv')).toHaveLength(2);
    // Shown and selected, it is removed.
    await app.click(on(45, 120));
    await page.keyboard.press('Delete');
    expect(await app.csv('#polar-dl-csv')).toHaveLength(1);
  });
});
