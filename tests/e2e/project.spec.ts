import JSZip from 'jszip';
import { type App, calibrationFile, calibrationTruth, chartFile, chartTruth, expect, type Point, test } from './app.ts';

async function heatmap(app: App) {
  const truth = await calibrationTruth('viridis');
  await app.goto('heatmap');
  await app.open(calibrationFile('viridis'));
  await app.placeGrid(truth.grid);
  await app.placeColorbar(truth);
  return truth;
}

const zipFile = (data: Buffer, name = 'project.zip') => ({ name, mimeType: 'application/zip', buffer: data });

test('a project zip reopens with every tool and gives the same numbers', async ({ app, page }) => {
  const truth = await heatmap(app);
  await app.fill('#panel-name', 'Fig 1a: IL-6 / TNF');
  const heatmapCsv = (await app.download('#dl-csv')).text;

  // The other tools' panels live in the same project.
  await app.tool('roi');
  await app.placeColorbar(truth);
  await page.locator('#tool-rect').click();
  await app.drag({ x: 150, y: 70 }, { x: 190, y: 110 });
  const roiCsv = (await app.download('#roi-dl-long')).text;
  await app.tool('map');
  await app.placeGrid(truth.grid);
  await app.placeColorbar(truth);
  await page.locator('#sec-map-results summary', { hasText: 'Options' }).click();
  await app.fill('#map-bin', 30);
  const mapCsv = (await app.download('#map-dl-csv')).text;

  const { name, data } = await app.download('#btn-export-zip');
  expect(name).toBe('colordigitizer-viridis.zip');
  const zip = await JSZip.loadAsync(data);
  const files = Object.keys(zip.files);
  expect(files).toEqual(expect.arrayContaining(['project.json', 'source/viridis.png', 'source/page-1.png']));
  // The zip's data files are the downloads.
  const dataFiles = await Promise.all(
    files.filter((f) => f.startsWith('data/')).map((f) => zip.file(f)?.async('string')),
  );
  expect(dataFiles).toEqual(expect.arrayContaining([heatmapCsv, mapCsv, roiCsv]));

  // A fresh page, as on another day.
  await page.goto('about:blank');
  await app.goto('heatmap');
  await app.open(zipFile(data));
  await expect(page.locator('#panel-name')).toHaveValue('Fig 1a: IL-6 / TNF');
  expect((await app.download('#dl-csv')).text).toBe(heatmapCsv);
  await app.tool('roi');
  expect((await app.download('#roi-dl-long')).text).toBe(roiCsv);
  await app.tool('map');
  expect((await app.download('#map-dl-csv')).text).toBe(mapCsv);
});

test('plot and polar panels survive the zip', async ({ app, page }) => {
  const bar = await chartTruth<{
    axes: { y: { ticks: { pos: Point; value: number }[] } };
    bars: { rect: { x0: number; x1: number; y0: number } }[];
  }>('bar-simple');
  await app.goto('plot');
  await app.open(chartFile('bar-simple'));
  await page.locator('#plot-value-place').click();
  for (const k of [bar.axes.y.ticks[0], bar.axes.y.ticks[5]]) {
    await app.click(k.pos);
    await app.typeFocused(k.value);
  }
  await page.locator('#plot-add-points').click();
  for (const b of bar.bars) await app.click({ x: (b.rect.x0 + b.rect.x1) / 2, y: b.rect.y0 });
  await page.keyboard.press('Escape');
  const plotCsv = (await app.download('#plot-dl-csv')).text;

  await app.tool('polar');
  await page.locator('#polar-kind').selectOption('polar-scatter');
  await page.locator('#polar-center-place').click();
  await app.click({ x: 300, y: 250 });
  await page.locator('#polar-radius-place').click();
  for (const [x, v] of [
    [350, 1],
    [400, 2],
  ]) {
    await app.click({ x, y: 250 });
    await app.typeFocused(v);
  }
  await page.locator('#polar-add-points').click();
  await app.click({ x: 300, y: 100 });
  await page.keyboard.press('Escape');
  const polarCsv = (await app.download('#polar-dl-csv')).text;

  const { data } = await app.download('#btn-export-zip');
  await page.goto('about:blank');
  await app.goto('plot');
  await app.open(zipFile(data));
  expect((await app.download('#plot-dl-csv')).text).toBe(plotCsv);
  await app.tool('polar');
  expect((await app.download('#polar-dl-csv')).text).toBe(polarCsv);
});

test.describe('broken files', () => {
  test.use({ allowedErrors: [/./] });

  test('a zip that is no project is refused, and the open project stays', async ({ app, page }) => {
    await heatmap(app);
    const before = (await app.download('#dl-csv')).text;
    page.on('dialog', (d) => d.accept());
    const other = new JSZip().file('notes.txt', 'not a project');
    for (const buffer of [Buffer.from('not a zip'), await other.generateAsync({ type: 'nodebuffer' })]) {
      await page.locator('#file-input').setInputFiles(zipFile(buffer, 'broken.zip'));
      await expect(page.locator('#toast')).toContainText('Could not open broken.zip');
      expect((await app.download('#dl-csv')).text).toBe(before);
    }
  });

  test('a file that is no image, and an unsupported type, are refused', async ({ app, page }) => {
    await heatmap(app);
    const before = (await app.download('#dl-csv')).text;
    page.on('dialog', (d) => d.accept());
    await page
      .locator('#file-input')
      .setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('nope') });
    await expect(page.locator('#toast')).toContainText('Could not open broken.png');
    await page
      .locator('#file-input')
      .setInputFiles({ name: 'table.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('nope') });
    await expect(page.locator('#toast')).toContainText('Unsupported file type: table.xlsx');
    expect((await app.download('#dl-csv')).text).toBe(before);
  });
});

test('opening a file over a calibration asks first', async ({ app, page }) => {
  await heatmap(app);
  const before = (await app.download('#dl-csv')).text;
  page.once('dialog', (d) => d.dismiss());
  await page.locator('#file-input').setInputFiles(calibrationFile('jet'));
  await expect(page.locator('#source-label')).toHaveText('viridis.png');
  expect((await app.download('#dl-csv')).text).toBe(before);

  page.once('dialog', (d) => d.accept());
  await app.open(calibrationFile('jet'));
  await expect(page.locator('#grid-state')).toHaveText('not placed');
  await expect(page.locator('#dl-csv')).toBeDisabled();
});

test('data files of similarly named panels do not replace each other in the zip', async ({ app, page }) => {
  const truth = await calibrationTruth('viridis');
  await app.goto('heatmap');
  await app.open(calibrationFile('viridis'));
  await app.placeGrid(truth.grid);
  await app.placeColorbar(truth);
  await app.fill('#panel-name', 'Fig 2');
  await page.locator('#panel-add').click();
  await app.placeGrid(truth.grid);
  await app.placeColorbar(truth);
  await app.fill('#panel-name', 'Fig 2 long');
  const zip = await JSZip.loadAsync((await app.download('#btn-export-zip')).data);
  const data = Object.values(zip.files).filter((f) => f.name.startsWith('data/') && !f.dir);
  // A matrix and a long CSV per panel.
  expect(data.map((f) => f.name)).toHaveLength(4);
});
