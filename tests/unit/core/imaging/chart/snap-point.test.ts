// Tests of snapping rough points onto chart elements, on the synthetic chart fixtures with known truth: each
// truth point is moved by a few deterministic offsets (some landing just outside the element) and snapped
// back. The value-direction error must stay within 0.5 px (the goal behind it is < 0.1% value error); the
// largest error per fixture and role is printed as a table.

import assert from 'node:assert/strict';
import { loadChartFixture } from '@tests/helpers/chart-fixtures.ts';
import { afterAll, test } from 'vitest';
import { agreeing, runEdge, type SnapOptions, snapChartPoint } from '@/core/imaging/chart/snap-point.ts';
import type { Point, Rgb } from '@/shared/types/index.ts';

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
interface Series {
  rgb: Rgb;
  hollow: boolean;
  size?: number;
}
interface Bar {
  series: number;
  rect: Rect;
  err?: number[];
  errPage?: number[];
  errDrawn?: 'upper';
}
interface PointTruth {
  series: number;
  page: Point;
  errPage?: { x?: number[]; y?: number[] };
}
interface BoxTruth {
  rgb: Rgb;
  page: { center: number; halfWidth: number; capHalfWidth: number; q: number[] };
}
interface Chart {
  orientation?: 'vertical' | 'horizontal';
  series: Series[];
  bars?: Bar[];
  points?: PointTruth[];
  boxes?: BoxTruth[];
}

// Offsets (across, along the value direction), px: on the element, beside it, and up to 5 px off its edge.
const JITTER: [number, number][] = [
  [0, 0],
  [5, 0],
  [-5, 0],
  [0, 5],
  [0, -5],
  [4, 4],
  [-4, -4],
  [3, -5],
  [-3, 5],
];

interface Case {
  /** The truth: v along the value direction, a across it. */
  a: number;
  v: number;
  /** How far across the answer may be from the truth. */
  acrossTol: number;
  opts: SnapOptions;
}

const table: Record<string, { cases: number; maxValue: number; maxAcross: number; misses: number }> = {};
afterAll(() => console.table(table));

function run(fixture: string, label: string, cases: Case[]) {
  const { img } = loadChartFixture(fixture);
  let maxValue = 0;
  let maxAcross = 0;
  const failures: string[] = [];
  for (const c of cases)
    for (const [da, dv] of JITTER) {
      const y = c.opts.valueDir === 'y';
      const p = y ? { x: c.a + da, y: c.v + dv } : { x: c.v + dv, y: c.a + da };
      const r = snapChartPoint(img, p, c.opts);
      if (!r) {
        failures.push(`null at ${p.x.toFixed(1)},${p.y.toFixed(1)} (truth v ${c.v})`);
        continue;
      }
      const [ra, rv] = y ? [r.point.x, r.point.y] : [r.point.y, r.point.x];
      const ev = Math.abs(rv - c.v);
      const ea = Math.abs(ra - c.a);
      maxValue = Math.max(maxValue, ev);
      maxAcross = Math.max(maxAcross, ea);
      if (ev > 0.5 || ea > c.acrossTol)
        failures.push(
          `${p.x.toFixed(1)},${p.y.toFixed(1)}: v ${rv.toFixed(3)} vs ${c.v}, a ${ra.toFixed(2)} vs ${c.a}`,
        );
    }
  table[`${fixture} ${label}`] = {
    cases: cases.length * JITTER.length,
    maxValue: +maxValue.toFixed(3),
    maxAcross: +maxAcross.toFixed(3),
    misses: failures.length,
  };
  assert.deepEqual(failures, [], `${fixture} ${label}`);
}

const reach = 12;

function barTops(fixture: string) {
  const { truth } = loadChartFixture<Chart>(fixture);
  const horizontal = truth.orientation === 'horizontal';
  return (truth.bars ?? []).map((b): Case => {
    const s = truth.series[b.series];
    const r = b.rect;
    return {
      a: horizontal ? (r.y0 + r.y1) / 2 : (r.x0 + r.x1) / 2,
      v: horizontal ? r.x1 : r.y0,
      acrossTol: 1,
      opts: { rgb: s.hollow ? null : s.rgb, role: 'bar-end', valueDir: horizontal ? 'x' : 'y', reach },
    };
  });
}

for (const f of ['bar-simple', 'bar-grouped', 'bar-stacked', 'bar-horizontal', 'bar-hollow', 'bar-log'])
  test(`bar ends: ${f}`, () => run(f, 'bar-end', barTops(f)));

// Error bars on bars: black, centered on the bar (bar-grouped hides the lower half inside the bar). Left out:
// an end within 3 px of the bar's end, where the cap's stroke runs into the bar's outline and the two cannot
// be told apart (one bar of bar-grouped: cap 1.7 px above the outline's middle). Across, the answer must lie
// within the bar; dots drawn over the error line can pull it off the line's middle.
function barErrors(fixture: string) {
  const { truth } = loadChartFixture<Chart>(fixture);
  const horizontal = truth.orientation === 'horizontal';
  return (truth.bars ?? []).flatMap((b): Case[] => {
    if (!b.errPage) return [];
    const r = b.rect;
    const a = horizontal ? (r.y0 + r.y1) / 2 : (r.x0 + r.x1) / 2;
    const top = horizontal ? r.x1 : r.y0;
    const ends = (b.errDrawn === 'upper' ? [b.errPage[1]] : b.errPage).filter((v) => Math.abs(v - top) >= 3);
    return ends.map((v) => ({
      a,
      v,
      acrossTol: (horizontal ? r.y1 - r.y0 : r.x1 - r.x0) / 2,
      opts: { rgb: null, role: 'error-end', valueDir: horizontal ? 'x' : 'y', reach: 6 },
    }));
  });
}

for (const f of ['bar-simple', 'bar-grouped', 'bar-horizontal', 'bar-hollow', 'bar-log'])
  test(`error bar ends on bars: ${f}`, () => run(f, 'error-end', barErrors(f)));

// Error bar ends on points. Left out: ends hidden by their own marker, and ends with another point's end of
// the same direction within 8 px across and 3 px along, where a rough point 5 px off is nearer the other one
// (two x error ends in scatter-errorbars, 6 px apart across and 1.5 px along).
test('error bar ends on points: scatter-errorbars (x and y)', () => {
  const { truth } = loadChartFixture<Chart>('scatter-errorbars');
  const points = truth.points ?? [];
  const ends = (dir: 'x' | 'y') =>
    points.flatMap((p) => (p.errPage?.[dir] ?? []).map((v) => ({ v, a: dir === 'y' ? p.page.x : p.page.y })));
  const cases: Case[] = [];
  for (const p of points) {
    const s = truth.series[p.series];
    const r = (s.size ?? 8) / 2 + 4;
    for (const dir of ['x', 'y'] as const)
      for (const v of p.errPage?.[dir] ?? []) {
        const a = dir === 'y' ? p.page.x : p.page.y;
        const crowded = ends(dir).some((e) => e.a !== a && Math.abs(e.a - a) < 8 && Math.abs(e.v - v) < 3);
        if (Math.abs(v - p.page[dir]) > r && !crowded)
          cases.push({
            a,
            v,
            acrossTol: 3,
            opts: { rgb: s.rgb, role: 'error-end', valueDir: dir, reach: 6 },
          });
      }
  }
  assert.ok(cases.length >= 24);
  run('scatter-errorbars', 'error-end', cases);
});

// Box plots: quartiles are the box's edges (bar ends), the median a black line, whisker ends caps.
for (const f of ['box', 'box-hollow'])
  test(`box plots: ${f}`, () => {
    const { truth } = loadChartFixture<Chart>(f);
    const boxes = truth.boxes ?? [];
    const quartiles: Case[] = boxes.flatMap((b) =>
      [1, 3].map((i) => ({
        a: b.page.center,
        v: b.page.q[i],
        acrossTol: 1,
        opts: { rgb: truth.series[0].hollow ? null : b.rgb, role: 'bar-end', valueDir: 'y', reach: 8 } as SnapOptions,
      })),
    );
    // The mean's + sits on the box's middle: the median is read beside it. A line keeps the rough point's
    // position across.
    const medians: Case[] = boxes.map((b) => ({
      a: b.page.center + b.page.halfWidth / 2,
      v: b.page.q[2],
      acrossTol: b.page.halfWidth / 2 + 5,
      opts: { rgb: null, role: 'line', valueDir: 'y', reach: 6 },
    }));
    const whiskers: Case[] = boxes.flatMap((b) =>
      [0, 4].map((i) => ({
        a: b.page.center,
        v: b.page.q[i],
        acrossTol: 0.5,
        opts: { rgb: null, role: 'error-end', valueDir: 'y', reach: 6 } as SnapOptions,
      })),
    );
    run(f, 'quartiles', quartiles);
    run(f, 'median', medians);
    run(f, 'whiskers', whiskers);
  });

// Markers. Left out: markers mostly covered by one drawn later within a marker's width (line-markers draws its
// three series in order, and at day 0 the black circle lies under the red square and the blue triangle), and
// markers with error caps of their own color on or just past their outline, which read as part of the marker
// (line-markers' SEM bars end 1–4 px from the center of a 9 px marker; on a triangle the upper cap sticks out
// of its narrow top and the lower one runs along its base, moving the middle 0.6 px).
function markers(fixture: string): Case[] {
  const { truth } = loadChartFixture<Chart>(fixture);
  const points = truth.points ?? [];
  const covered = (i: number) => {
    const p = points[i];
    const size = truth.series[p.series].size ?? 8;
    if (points.some((q, j) => j > i && Math.hypot(q.page.x - p.page.x, q.page.y - p.page.y) < size)) return true;
    return (p.errPage?.y ?? []).some((v) => Math.abs(v - p.page.y) < 0.75 * size);
  };
  return points
    .filter((_, i) => !covered(i))
    .map((p) => ({
      a: p.page.x,
      v: p.page.y,
      acrossTol: 0.5,
      opts: { rgb: truth.series[p.series].rgb, role: 'marker', valueDir: 'y', reach: 8 },
    }));
}

for (const f of ['scatter-3series', 'scatter-shapes', 'scatter-errorbars', 'scatter-axes-topright', 'line-markers'])
  test(`markers: ${f}`, () => run(f, 'marker', markers(f)));

test('null when nothing of the color is within reach', () => {
  const { img } = loadChartFixture('bar-simple');
  assert.equal(
    snapChartPoint(img, { x: 400, y: 100 }, { rgb: [191, 191, 191], role: 'bar-end', valueDir: 'y', reach: 8 }),
    null,
  );
  assert.equal(
    snapChartPoint(img, { x: 400, y: 100 }, { rgb: [10, 200, 10], role: 'marker', valueDir: 'y', reach: 8 }),
    null,
  );
});

test('runEdge: a 1.5 px black outline between gray and white, and a plain edge', () => {
  // Outline over [2.6, 4.1): pixel 2 holds 0.4 of it, pixel 3 all, pixel 4 0.1.
  const g = 191;
  const mix = (f: number, k: number) => Math.round(f * (1 - k));
  const run: Rgb[] = [g, g, mix(g, 0.4), 0, Math.round(255 * 0.9), 255, 255].map((v) => [v, v, v]);
  assert.ok(Math.abs((runEdge(run) ?? 0) - 3.35) < 0.02);
  // Red to white with the edge at 2.3.
  const plain: Rgb[] = [
    [200, 0, 0],
    [200, 0, 0],
    [Math.round(0.3 * 200 + 0.7 * 255), Math.round(0.7 * 255), Math.round(0.7 * 255)],
    [255, 255, 255],
    [255, 255, 255],
  ];
  assert.ok(Math.abs((runEdge(plain) ?? 0) - 2.3) < 0.02);
});

test('agreeing: the largest group within 0.4 px', () => {
  assert.equal(agreeing([10, 10.1, 10.2, 13, 15.5, 10.15])?.n, 4);
  assert.equal(agreeing([]), null);
});

test('a stacked bar: the end of a segment under a thin one, with blurred edges (real bar-16)', () => {
  // Low [120.4, 200), Medium [113.6, 120.4), High [100.3, 113.6) on white, columns 50–149; each column
  // blurred over 4 px, as an upscaled figure is.
  const [W, H] = [200, 220];
  const low: Rgb = [222, 160, 161];
  const medium: Rgb = [224, 114, 114];
  const high: Rgb = [206, 61, 62];
  const at = (y: number): Rgb => {
    const parts: [number, number, Rgb][] = [
      [100.3, 113.6, high],
      [113.6, 120.4, medium],
      [120.4, 200, low],
    ];
    const c = [0, 0, 0];
    let k = 0;
    for (const [a, b, rgb] of parts) {
      const f = Math.max(0, Math.min(y + 1, b) - Math.max(y, a));
      for (let ch = 0; ch < 3; ch++) c[ch] += f * rgb[ch];
      k += f;
    }
    return c.map((v) => v + (1 - k) * 255) as Rgb;
  };
  const sharp = Array.from({ length: H }, (_, y) => at(y));
  const blurred = sharp.map((_, y) => {
    const c = [0, 0, 0];
    for (let j = -2; j <= 1; j++)
      for (let ch = 0; ch < 3; ch++) c[ch] += sharp[Math.min(H - 1, Math.max(0, y + j))][ch] / 4;
    return c;
  });
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y++)
    for (let x = 50; x < 150; x++)
      for (let ch = 0; ch < 3; ch++) data[(y * W + x) * 4 + ch] = Math.round(blurred[y][ch]);
  const hit = snapChartPoint(
    { width: W, height: H, data },
    { x: 100, y: 116 },
    { rgb: low, role: 'bar-end', valueDir: 'y', reach: 16, end: -1 },
  );
  assert.ok(hit && Math.abs(hit.point.y - 120.4) < 0.6, JSON.stringify(hit));
});

test('a bar with an 11 px black outline: the end is its middle, not its inner edge (real bar-20)', () => {
  // Red fill from y 120 down, outline rows 109–119 and columns 40–50 / 150–160, on white.
  const [W, H] = [200, 220];
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 109; y < H; y++)
    for (let x = 40; x < 161; x++) {
      const line = y < 120 || x < 51 || x > 149;
      const i = (y * W + x) * 4;
      [data[i], data[i + 1], data[i + 2]] = line ? [0, 0, 0] : [253, 1, 0];
    }
  const hit = snapChartPoint(
    { width: W, height: H, data },
    { x: 100, y: 112 },
    { rgb: [253, 1, 0], role: 'bar-end', valueDir: 'y', reach: 30 },
  );
  assert.ok(hit && Math.abs(hit.point.y - 114.5) < 0.3, JSON.stringify(hit));
});
