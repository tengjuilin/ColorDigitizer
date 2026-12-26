// The `app` fixture of the e2e tests: opens the extract page and drives it as a person does (clicks at page pixels of
// the figure, typed values, downloads). Every test also checks two things by itself: the page logs no error, and it
// sends nothing to another server (files never leave the browser, and no test can spend money on a real model).
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test as base, type Download, expect, type Page } from '@playwright/test';

export { expect };

export interface Point {
  x: number;
  y: number;
}
export type Tool = 'heatmap' | 'roi' | 'map' | 'plot' | 'polar';

const root = resolve(import.meta.dirname, '..');
export const calibrationFile = (name: string) => resolve(root, `src/testing/fixtures/calibration/${name}.png`);
export const chartFile = (name: string) => resolve(root, `src/testing/fixtures/charts/${name}.png`);
export const examplePdf = resolve(root, 'public/examples/example.pdf');

export const readJson = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, 'utf8'));
export const calibrationTruth = (name: string) =>
  readJson<CalibrationTruth>(resolve(root, `src/testing/fixtures/calibration/${name}.json`));
export const chartTruth = <T>(name: string) => readJson<T>(resolve(root, `src/testing/fixtures/charts/${name}.json`));

/** src/testing/fixtures/calibration/<name>.json: a heatmap with a vertical colorbar. */
export interface CalibrationTruth {
  grid: { x0: number; y0: number; x1: number; y1: number; rows: number; cols: number };
  colorbar: { x0: number; x1: number; y0: number; y1: number; min: number; max: number };
  ticks: { value: number; y: number }[];
  values: number[];
}

/** Rows of cells of a CSV text (quoted cells included). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') cell += text[++i];
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',' || c === '\n') {
      rows[rows.length - 1].push(cell);
      cell = '';
      if (c === '\n') rows.push([]);
    } else cell += c;
  }
  if (cell || rows[rows.length - 1].length) rows[rows.length - 1].push(cell);
  return rows.filter((r) => r.length);
}

/** Every value within `tolerance` of its truth; the message names the worst one. */
export function expectClose(actual: number[], truth: number[], tolerance: number) {
  expect(actual).toHaveLength(truth.length);
  const off = actual.map((v, i) => Math.abs(v - truth[i]));
  // NaN (an empty cell) compares false with everything, so it is looked for by itself.
  const worst = off.reduce((a, d, i) => (Number.isNaN(d) || d > off[a] ? i : a), 0);
  expect(off[worst], `value ${worst}: ${actual[worst]} instead of ${truth[worst]}`).toBeLessThanOrEqual(tolerance);
}

export class App {
  constructor(readonly page: Page) {}

  async goto(tool: Tool = 'heatmap') {
    await this.page.goto(`extract.html#${tool}`);
    await expect(this.page.locator(`[data-tool-link="${tool}"]`)).toHaveAttribute('aria-current', /page|true/);
  }

  /** Open a file through the file input, and wait until its picture is shown. */
  async open(path: string | { name: string; mimeType: string; buffer: Buffer }) {
    await this.page.locator('#file-input').setInputFiles(path);
    const name = typeof path === 'string' ? path.split('/').pop()! : path.name;
    if (!name.endsWith('.zip')) await expect(this.page.locator('#source-label')).toHaveText(name);
    await expect(this.page.locator('#view-tools')).toBeVisible();
    await expect(this.page.locator('#status-msg')).toHaveText('');
  }

  /** Switch to a tool with the navigation bar; an app that is off is turned on in Settings first. */
  async tool(tool: Tool) {
    const link = this.page.locator(`[data-tool-link="${tool}"]`);
    if (!(await link.isVisible())) {
      await this.openSettings('apps');
      await this.page.locator(`#set-app-${tool}`).check();
      await this.page.getByRole('button', { name: 'Close settings' }).click();
    }
    await link.click();
    await expect(this.page).toHaveURL(new RegExp(`#${tool}$`));
  }

  /** Where a page pixel of the figure is in the window. Fits the figure first, so the view is known. */
  async at(p: Point): Promise<Point> {
    await this.page.locator('#zoom-fit').click();
    const size = /(\d+) × (\d+)/.exec((await this.page.locator('#source-info').textContent()) ?? '');
    if (!size) throw new Error('No figure is open.');
    const [W, H] = [Number(size[1]), Number(size[2])];
    const box = (await this.page.locator('#viewer').boundingBox())!;
    // The same fit as Viewer.fit (src/extract/viewer.ts): 16 px of padding, centered.
    const scale = Math.min((box.width - 32) / W, (box.height - 32) / H);
    return {
      x: box.x + (box.width - W * scale) / 2 + p.x * scale,
      y: box.y + (box.height - H * scale) / 2 + p.y * scale,
    };
  }

  async click(p: Point, { alt = false, shift = false } = {}) {
    const s = await this.at(p);
    if (alt) await this.page.keyboard.down('Alt');
    if (shift) await this.page.keyboard.down('Shift');
    await this.page.mouse.move(s.x, s.y);
    await this.page.mouse.down();
    await this.page.mouse.up();
    if (shift) await this.page.keyboard.up('Shift');
    if (alt) await this.page.keyboard.up('Alt');
  }

  async drag(from: Point, to: Point) {
    const a = await this.at(from);
    const b = await this.at(to);
    await this.page.mouse.move(a.x, a.y);
    await this.page.mouse.down();
    await this.page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await this.page.mouse.move(b.x, b.y, { steps: 4 });
    await this.page.mouse.up();
  }

  /** Type into the field that has the focus (the app focuses a new tick's value) and leave it. */
  async typeFocused(value: number | string) {
    await expect(this.page.locator('input:focus')).toHaveCount(1);
    await this.page.keyboard.type(String(value));
    await this.page.keyboard.press('Enter');
  }

  /** Fill a field and commit it as Tab does. */
  async fill(selector: string, value: number | string) {
    await this.page.locator(selector).fill(String(value));
    await this.page.locator(selector).blur();
  }

  /** Press a download button and read the file it saves. */
  async download(selector: string): Promise<{ name: string; data: Buffer; text: string }> {
    const saved = this.page.waitForEvent('download');
    await this.page.locator(selector).click();
    const d: Download = await saved;
    const data = await readFile(await d.path());
    return { name: d.suggestedFilename(), data, text: data.toString('utf8') };
  }

  async csv(selector: string) {
    return parseCsv((await this.download(selector)).text);
  }

  /** Open the Settings dialog at a section (its data-settings-tab id). */
  async openSettings(section: string) {
    await this.page.locator('#btn-settings').click();
    await this.page.locator(`[data-settings-tab="${section}"]`).click();
  }

  // ---- calibration steps shared by the heatmap, ROI and map tools

  /** Press a placing button, unless the app started that step by itself (Heatmap, ROI, Map): pressed again, it cancels. */
  async startPlacing(button: '#grid-place' | '#bar-place') {
    const place = this.page.locator(button);
    if ((await place.getAttribute('aria-pressed')) !== 'true') await place.click();
    await expect(place).toHaveAttribute('aria-pressed', 'true');
  }

  async placeGrid(g: CalibrationTruth['grid']) {
    await this.startPlacing('#grid-place');
    await this.click({ x: g.x0, y: g.y0 });
    await this.click({ x: g.x1, y: g.y1 });
  }

  /** Both ends of the colorbar, then its ticks (the app starts placing them by itself). */
  async placeColorbar(t: CalibrationTruth) {
    const x = (t.colorbar.x0 + t.colorbar.x1) / 2;
    await this.startPlacing('#bar-place');
    await this.click({ x, y: t.colorbar.y1 - 1 });
    await this.click({ x, y: t.colorbar.y0 });
    for (const k of t.ticks) {
      await this.click({ x, y: k.y });
      await this.typeFocused(k.value);
    }
    await this.page.locator('#mode-done').click();
    await expect(this.page.locator('#bar-state')).toHaveText(`${t.ticks.length} ticks`);
  }
}

/** Messages the app is expected to log in a test, so they do not fail it. */
type Allowed = { allowedErrors: RegExp[] };

export const test = base.extend<{ app: App } & Allowed>({
  allowedErrors: [[], { option: true }],
  app: async ({ page, baseURL, allowedErrors }, provide) => {
    const errors: string[] = [];
    const outside: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    // A page.route in a test is asked first, so a test can answer for a server it expects.
    await page.context().route(
      (url) => /^https?:$/.test(url.protocol) && url.origin !== new URL(baseURL!).origin,
      (route) => {
        outside.push(route.request().url());
        return route.abort();
      },
    );
    await provide(new App(page));
    expect(outside, 'requests to other servers').toEqual([]);
    expect(
      errors.filter((e) => !allowedErrors.some((re) => re.test(e))),
      'errors on the page',
    ).toEqual([]);
  },
});

/** A PDF of blank pages with the given sizes in points, each with a gray square in its middle. */
function pdfWithPages(sizes: [w: number, h: number][]) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${sizes.length} /Kids [${sizes.map((_, i) => `${3 + 2 * i} 0 R`).join(' ')}] >>`,
    ...sizes.flatMap(([w, h], i) => {
      const draw = `0.5 g ${w / 2 - 50} ${h / 2 - 50} 100 100 re f`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${4 + 2 * i} 0 R /Resources << >> >>`,
        `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`,
      ];
    }),
  ];
  let out = '%PDF-1.4\n';
  const at = objects.map((o, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return start;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
export const pdfFile = (name: string, sizes: [number, number][]) => ({
  name,
  mimeType: 'application/pdf',
  buffer: pdfWithPages(sizes),
});
