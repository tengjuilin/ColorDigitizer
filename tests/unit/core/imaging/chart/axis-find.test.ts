// Tests of finding a chart's axis lines, tick marks and tick labels from a rough plot-area box, on the
// synthetic chart fixtures with known truth. The box is the true plot area moved off by a few percent; tick
// positions must be within 0.5 px of the truth and label boxes must overlap the truth's text boxes. The worst
// errors per fixture are printed as a table.

import assert from 'node:assert/strict';
import { loadChartFixture } from '@tests/helpers/chart-fixtures.ts';
import { afterAll, test } from 'vitest';
import { axisTicks, findAxisLines, findAxisTickLabels, plotAreaOf } from '@/core/imaging/chart/axis-find.ts';
import type { AxisSide, Box, Point } from '@/shared/types/index.ts';

interface AxisTruth {
  side: AxisSide;
  ticks: { pos: Point; label: string; box: Box }[];
  line: { from: number; to: number; at: number; width: number };
  breaks?: { from: number; to: number }[];
}
interface Chart {
  plotArea: Box;
  frame?: boolean;
  axes: { x: AxisTruth; y: AxisTruth };
}

const FIXTURES = [
  'bar-simple',
  'bar-grouped',
  'bar-stacked',
  'bar-horizontal',
  'bar-hollow',
  'bar-log',
  'axis-break',
  'box',
  'box-hollow',
  'scatter-3series',
  'scatter-shapes',
  'scatter-errorbars',
  'scatter-log',
  'scatter-axes-topright',
  'line-markers',
  'line-dense',
];

const iou = (a: Box, b: Box) => {
  const w = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const h = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const area = (r: Box) => (r.x1 - r.x0) * (r.y1 - r.y0);
  return (w * h) / (area(a) + area(b) - w * h);
};

const table: Record<string, { lineAt: number; ticks: number; tickErr: number; labels: number; minIoU: number }> = {};
afterAll(() => console.table(table));

// Rough boxes: the plot area with each edge moved by up to 5% of its size, in two directions.
const ROUGH = [
  [-0.04, 0.05, 0.03, -0.02],
  [0.05, -0.03, -0.05, 0.04],
];

for (const name of FIXTURES)
  test(`axes: ${name}`, () => {
    const { img, truth } = loadChartFixture<Chart>(name);
    const pa = truth.plotArea;
    const W = pa.x1 - pa.x0;
    const H = pa.y1 - pa.y0;
    let lineAt = 0;
    let tickErr = 0;
    let nTicks = 0;
    let nLabels = 0;
    let minIoU = 1;
    for (const [dx0, dy0, dx1, dy1] of ROUGH) {
      const box = { x0: pa.x0 + dx0 * W, y0: pa.y0 + dy0 * H, x1: pa.x1 + dx1 * W, y1: pa.y1 + dy1 * H };
      const lines = findAxisLines(img, box);
      const expected = new Set<AxisSide>([truth.axes.x.side, truth.axes.y.side]);
      if (truth.frame) for (const s of ['top', 'right'] as const) expected.add(s);
      assert.deepEqual(Object.keys(lines).sort(), [...expected].sort(), `${name}: sides`);
      for (const axis of [truth.axes.x, truth.axes.y]) {
        const line = lines[axis.side];
        assert.ok(line);
        lineAt = Math.max(lineAt, Math.abs(line.at - axis.line.at));
        assert.ok(Math.abs(line.at - axis.line.at) <= 0.5, `${name} ${axis.side} at ${line.at} vs ${axis.line.at}`);
        assert.equal(line.width, axis.line.width, `${name} ${axis.side} width`);
        const { marks } = axisTicks(img, line);
        const majors = marks.filter((m) => m.major);
        const horizontal = axis.side === 'bottom' || axis.side === 'top';
        // A tick at the end of a break, under the "//" mark, may be missed: the slash crosses the tick mark,
        // so findAxisTickMarks does not see a straight mark there (axis-break's "10", at the lower piece's top).
        const atBreak = (along: number) =>
          (axis.breaks ?? []).some((b) => Math.min(Math.abs(along - b.from), Math.abs(along - b.to)) < 1);
        const found = (along: number) => majors.some((m) => Math.abs(m.pos - along) <= 0.5);
        const ticks = axis.ticks.filter(
          (t) => found(horizontal ? t.pos.x : t.pos.y) || !atBreak(horizontal ? t.pos.x : t.pos.y),
        );
        assert.ok(ticks.length >= axis.ticks.length - (axis.breaks?.length ?? 0) * 2);
        assert.equal(majors.length, ticks.length, `${name} ${axis.side}: major marks`);
        const labels = findAxisTickLabels(img, line, marks);
        for (const t of ticks) {
          const along = horizontal ? t.pos.x : t.pos.y;
          const m = majors.reduce((b, k) => (Math.abs(k.pos - along) < Math.abs(b.pos - along) ? k : b));
          tickErr = Math.max(tickErr, Math.abs(m.pos - along));
          assert.ok(Math.abs(m.pos - along) <= 0.5, `${name} ${axis.side} tick ${t.label}: ${m.pos} vs ${along}`);
          nTicks++;
          const label = labels.find((l) => l.mark === m.pos);
          assert.ok(label?.box, `${name} ${axis.side} label ${t.label}: none`);
          const o = iou(label.box, t.box);
          minIoU = Math.min(minIoU, o);
          assert.ok(o >= 0.5, `${name} ${axis.side} label ${t.label}: IoU ${o.toFixed(2)}`);
          nLabels++;
        }
      }
      // Matplotlib's frame spines are lines without tick marks.
      if (truth.frame)
        for (const s of ['top', 'right'] as const) {
          const line = lines[s];
          assert.ok(line);
          assert.equal(axisTicks(img, line).marks.length, 0, `${name} ${s} spine marks`);
        }
      const area = plotAreaOf(lines);
      assert.ok(area);
      for (const k of ['x0', 'y0', 'x1', 'y1'] as const)
        assert.ok(Math.abs(area[k] - pa[k]) <= 0.5, `${name} plot area ${k}: ${area[k]} vs ${pa[k]}`);
    }
    table[name] = {
      lineAt: +lineAt.toFixed(3),
      ticks: nTicks,
      tickErr: +tickErr.toFixed(3),
      labels: nLabels,
      minIoU: +minIoU.toFixed(2),
    };
  });

test('findAxisLines: nothing on a blank page', () => {
  const { img } = loadChartFixture('bar-simple');
  assert.deepEqual(findAxisLines(img, { x0: 300, y0: 60, x1: 340, y1: 100 }), {});
});

test('a thick log axis on a large image: dense outward marks, touching majors and minors (real bar-20)', () => {
  // 3800 × 1400 white (axis lines up to 16 px); left axis x 400–414 (15 px) from y 200 to 1200, bottom axis y 1200–1214; log decades
  // every 200 px, majors 31 px long and 13 px thick, minors 16 px long and 6 px thick, all pointing left.
  const [W, H] = [3800, 1400];
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const black = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(H, Math.round(y1)); y++)
      for (let x = Math.max(0, Math.round(x0)); x < Math.min(W, Math.round(x1)); x++)
        data.fill(0, (y * W + x) * 4, (y * W + x) * 4 + 3);
  };
  black(400, 200, 415, 1215);
  black(400, 1200, 1000, 1215);
  const majors = [1200, 1000, 800, 600, 400, 200];
  for (const m of majors) {
    black(369, m - 6, 400, m + 7);
    if (m === 200) continue;
    for (let k = 2; k <= 9; k++) {
      const y = m - 200 * Math.log10(k);
      black(384, y - 3, 400, y + 3);
    }
  }
  const lines = findAxisLines(img(), { x0: 405, y0: 205, x1: 990, y1: 1205 });
  function img() {
    return { width: W, height: H, data };
  }
  const left = lines.left;
  assert.ok(left && Math.abs(left.at - 407.5) < 0.6, JSON.stringify(left));
  const found = axisTicks(img(), left)
    .marks.filter((m) => m.major)
    .map((m) => m.pos);
  for (const m of majors.slice(0, 5))
    assert.ok(
      found.some((p) => Math.abs(p - (m + 0.5)) < 0.6),
      `${m}: ${found}`,
    );
});

test('findAxisLines reads each pixel a few times only, also on a gray page', () => {
  const { img, truth } = loadChartFixture<Chart>('bar-simple');
  for (const tint of [0, 100]) {
    let reads = 0;
    const pixels = img.data.map((v, i) => (i % 4 === 3 ? v : v - tint));
    const data = new Proxy(pixels, {
      get: (d, k) => {
        reads++;
        return Reflect.get(d, k, d);
      },
    });
    const lines = findAxisLines({ ...img, data } as typeof img, truth.plotArea);
    assert.ok(lines.left && lines.bottom);
    const perPixel = reads / (img.width * img.height);
    assert.ok(perPixel < 30, `${perPixel.toFixed(1)} reads per pixel`);
  }
});
