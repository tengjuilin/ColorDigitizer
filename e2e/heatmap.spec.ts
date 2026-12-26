import { calibrationFile, calibrationTruth, examplePdf, expect, expectClose, test } from './app.ts';

for (const name of ['viridis', 'jet', 'coolwarm']) {
  test(`${name}: grid and colorbar by hand give the values of the figure`, async ({ app, page }) => {
    const truth = await calibrationTruth(name);
    const { rows, cols } = truth.grid;
    await app.goto('heatmap');
    await app.open(calibrationFile(name));
    await expect(page.locator('#dl-csv')).toBeDisabled();

    await app.placeGrid(truth.grid);
    // Rows and columns are counted from the colors.
    await expect(page.locator('#grid-state')).toHaveText(`${rows} × ${cols}`);
    await app.placeColorbar(truth);

    const table = await app.csv('#dl-csv');
    expect(table).toHaveLength(rows + 1);
    expectClose(
      table.slice(1).flatMap((r) => r.slice(1).map(Number)),
      truth.values,
      1,
    );
    // The table on the page shows the same cells.
    await expect(page.locator('#result-table tr')).toHaveCount(rows + 1);
  });
}

test('labels name the rows and columns of both CSVs', async ({ app, page }) => {
  const truth = await calibrationTruth('viridis');
  await app.goto('heatmap');
  await app.open(calibrationFile('viridis'));
  await app.placeGrid(truth.grid);
  await app.placeColorbar(truth);
  await page.locator('#sec-grid summary', { hasText: 'labels' }).click();
  await app.fill('#grid-row-labels', 'CD4, naive\nCD8 "eff"');
  await app.fill('#grid-col-labels', 'A\nB');

  const wide = await app.csv('#dl-csv');
  expect(wide[0].slice(0, 4)).toEqual(['row\\col', 'A', 'B', 'C3']);
  expect(wide.slice(1, 4).map((r) => r[0])).toEqual(['CD4, naive', 'CD8 "eff"', 'R3']);

  const long = await app.csv('#dl-long');
  expect(long).toHaveLength(1 + truth.values.length);
  expect(long[1].slice(2, 4)).toEqual(['CD4, naive', 'A']);
  // Same number in both files.
  expect(long[2][4]).toBe(wide[1][2]);
});

test('a known colormap replaces the bar in the figure', async ({ app, page }) => {
  const truth = await calibrationTruth('viridis');
  await app.goto('heatmap');
  await app.open(calibrationFile('viridis'));
  await app.placeGrid(truth.grid);
  await page.locator('#bar-source').selectOption('colormap');
  const values = page.locator('#tick-list input[aria-label="Tick value"]');
  await expect(values).toHaveCount(2);
  await values.nth(0).fill('0');
  await values.nth(1).fill('100');
  await values.nth(1).blur();
  const table = await app.csv('#dl-csv');
  expectClose(
    table.slice(1).flatMap((r) => r.slice(1).map(Number)),
    truth.values,
    1,
  );
});

test('dragging a grid corner re-reads the cells, and undo puts it back', async ({ app, page }) => {
  const truth = await calibrationTruth('viridis');
  const g = truth.grid;
  await app.goto('heatmap');
  await app.open(calibrationFile('viridis'));
  await app.placeGrid(g);
  await app.placeColorbar(truth);
  const before = (await app.download('#dl-csv')).text;

  await app.drag({ x: g.x1, y: g.y1 }, { x: g.x1 - 200, y: g.y1 - 200 });
  expect((await app.download('#dl-csv')).text).not.toBe(before);
  await page.locator('#btn-undo').click();
  expect((await app.download('#dl-csv')).text).toBe(before);
  await page.locator('#btn-redo').click();
  expect((await app.download('#dl-csv')).text).not.toBe(before);
});

for (const tool of ['heatmap', 'roi', 'map'] as const) {
  test(`${tool}: opening a figure starts the grid, and the grid starts the colorbar ends`, async ({ app, page }) => {
    const { grid: g } = await calibrationTruth('viridis');
    const pressed = (id: string, on: boolean) => expect(page.locator(id)).toHaveAttribute('aria-pressed', String(on));
    await app.goto(tool);
    await app.open(calibrationFile('viridis'));
    await pressed('#grid-place', true);
    await app.click({ x: g.x0, y: g.y0 });
    await app.click({ x: g.x1, y: g.y1 });
    // The map's plot area has no rows and columns to count.
    if (tool !== 'map') await expect(page.locator('#grid-state')).toHaveText(`${g.rows} × ${g.cols}`);
    await pressed('#grid-place', false);
    await pressed('#bar-place', true);
    // A known colormap needs no bar: the step ends, and a grid placed again does not bring it back.
    await page.locator('#bar-source').selectOption('colormap');
    await pressed('#bar-place', false);
    await app.placeGrid(g);
    await pressed('#bar-place', false);
  });
}

test('PDF: the grid step follows a page flip until it is cancelled', async ({ app, page }) => {
  await app.goto('heatmap');
  await app.open(examplePdf);
  const place = page.locator('#grid-place');
  await expect(place).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#page-next').click();
  await expect(page.locator('#panel-page-note')).toHaveText('on page 2');
  await expect(place).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await page.locator('#page-next').click();
  await expect(page.locator('#panel-page-note')).toHaveText('on page 3');
  await expect(place).toHaveAttribute('aria-pressed', 'false');
});

test('the chart tools wait for the user', async ({ app, page }) => {
  await app.goto('plot');
  await app.open(calibrationFile('viridis'));
  await expect(page.locator('#modebar')).toBeHidden();
});
