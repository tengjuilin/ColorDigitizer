import { calibrationFile, calibrationTruth, examplePdf, expect, expectClose, parseCsv, test } from './app.ts';

// The jet fixture is a grid of flat colored cells, so a region inside one cell has that cell's value everywhere.
const cellAt = (
  g: { x0: number; y0: number; x1: number; y1: number; rows: number; cols: number },
  r: number,
  c: number,
) => {
  const w = (g.x1 - g.x0) / g.cols;
  const h = (g.y1 - g.y0) / g.rows;
  return { x0: g.x0 + c * w, y0: g.y0 + r * h, x1: g.x0 + (c + 1) * w, y1: g.y0 + (r + 1) * h };
};
const column = (rows: string[][], name: string) => rows.slice(1).map((r) => Number(r[rows[0].indexOf(name)]));

test('a region measures the pixels inside it, also in real units', async ({ app, page }) => {
  const truth = await calibrationTruth('jet');
  await app.goto('roi');
  await app.open(calibrationFile('jet'));
  await app.placeColorbar(truth);

  const [r, c] = [3, 4];
  const box = cellAt(truth.grid, r, c);
  await page.locator('#tool-rect').click();
  await app.drag({ x: box.x0 + 10, y: box.y0 + 10 }, { x: box.x1 - 10, y: box.y1 - 20 });
  await expect(page.locator('#roi-state')).toHaveText('1 region');

  const px = await app.csv('#roi-dl-long');
  expect(px).toHaveLength(2);
  expect(px[0]).not.toContain('area_cm2');
  const value = truth.values[r * truth.grid.cols + c];
  const [area] = column(px, 'area_px');
  // 40 × 30 px, ± a pixel on each side for the mouse.
  expect(area).toBeGreaterThan(39 * 29 - 1);
  expect(area).toBeLessThan(41 * 31 + 1);
  expectClose(column(px, 'mean'), [value], 1);
  expect(column(px, 'signal_px')).toEqual([area]);
  expect(column(px, 'sum')[0] / area).toBeCloseTo(column(px, 'mean')[0], 2);

  // 100 px = 2 cm, so one pixel is 0.0004 cm².
  await page.locator('#scale-place').click();
  await app.click({ x: 100, y: 630 });
  await app.click({ x: 200, y: 630 });
  await app.typeFocused(2);
  await expect(page.locator('#scale-state')).toHaveText('2 cm');
  const cm = await app.csv('#roi-dl-long');
  expect(column(cm, 'area_cm2')[0] / area).toBeCloseTo(0.0004, 5);
});

test('a region drawn in one box is copied into every box', async ({ app, page }) => {
  const truth = await calibrationTruth('jet');
  const g = truth.grid;
  await app.goto('roi');
  await app.open(calibrationFile('jet'));
  await app.placeGrid(g);
  await expect(page.locator('#grid-state')).toHaveText(`${g.rows} × ${g.cols}`);
  await app.placeColorbar(truth);
  const box = cellAt(g, 0, 1);
  await page.locator('#tool-ellipse').click();
  await app.drag({ x: box.x0 + 15, y: box.y0 + 15 }, { x: box.x1 - 15, y: box.y1 - 15 });

  const long = await app.csv('#roi-dl-long');
  expect(long).toHaveLength(1 + truth.values.length);
  expectClose(column(long, 'mean'), truth.values, 1);
  // The table on the page has one row per box, and its CSV the same number of rows.
  expect(await app.csv('#roi-dl-csv')).toHaveLength(1 + truth.values.length);

  // Undo takes the region away with all its copies.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('#roi-state')).toHaveText('none');
});

test('a polygon closes with Enter, is renamed, and Delete removes it', async ({ app, page }) => {
  const truth = await calibrationTruth('jet');
  await app.goto('roi');
  await app.open(calibrationFile('jet'));
  await app.placeColorbar(truth);
  const box = cellAt(truth.grid, 1, 0);
  await page.locator('#tool-polygon').click();
  for (const p of [
    { x: box.x0 + 10, y: box.y0 + 10 },
    { x: box.x1 - 10, y: box.y0 + 10 },
    { x: box.x0 + 10, y: box.y1 - 10 },
  ])
    await app.click(p);
  await page.keyboard.press('Enter');
  await expect(page.locator('#roi-state')).toHaveText('1 region');
  await app.fill('#roi-name', 'Tumor, left');
  const { text } = await app.download('#roi-dl-long');
  const [head, row] = parseCsv(text);
  expect(row[head.indexOf('roi')]).toBe('Tumor, left');
  expect(row[head.indexOf('shape')]).toBe('polygon');
  // Half of a 40 × 40 px square.
  expectClose([Number(row[head.indexOf('area_px')])], [800], 60);

  await page.keyboard.press('Delete');
  await expect(page.locator('#roi-state')).toHaveText('none');
});

test('a scale bar measured first survives a page flip', async ({ app, page }) => {
  await app.goto('roi');
  await app.open(examplePdf);
  await page.locator('#scale-place').click();
  await app.click({ x: 300, y: 300 });
  await app.click({ x: 500, y: 300 });
  await app.typeFocused(3);
  await expect(page.locator('#scale-state')).toHaveText('3 cm');
  await page.locator('#page-next').click();
  await expect(page.locator('#panel-page-note')).toHaveText('on page 2');
  await page.locator('#page-prev').click();
  await expect(page.locator('#panel-page-note')).toHaveText('on page 1');
  await expect(page.locator('#scale-state')).toHaveText('3 cm');
});

test('ROI: the table shows box names as soon as they are typed', async ({ app, page }) => {
  const truth = await calibrationTruth('jet');
  await app.goto('roi');
  await app.open(calibrationFile('jet'));
  await app.placeGrid(truth.grid);
  await app.placeColorbar(truth);
  await page.locator('#tool-rect').click();
  await app.drag({ x: 95, y: 75 }, { x: 125, y: 105 });
  await expect(page.locator('#roi-result-table')).toContainText('R1 C1');
  await page.locator('#sec-grid summary', { hasText: 'Box names' }).click();
  await app.fill('#grid-box-labels', 'Mouse 1\nMouse 2');
  expect((await app.csv('#roi-dl-csv'))[1][0]).toBe('Mouse 1');
  await expect(page.locator('#roi-result-table')).toContainText('Mouse 1');
});
