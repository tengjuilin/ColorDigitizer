import assert from 'node:assert/strict';
import { drawMarker, fillWedge, strokePolyline } from '@tests/helpers/chart-paint.ts';
import { makeImage } from '@tests/helpers/images.ts';
import { test } from 'vitest';
import { angleDiff, TAU } from '@/core/imaging/polar/angles.ts';
import { detectRadar, detectRose, findSpokes, type PixelMask, unwrapPolar } from '@/core/imaging/polar/unwrap.ts';
import type { PixelImage, Point, Rgb } from '@/shared/types/index.ts';

const DEG = Math.PI / 180;
const GRID: Rgb = [176, 176, 176];
const at = (c: Point, a: number, r: number) => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });

function circle(img: PixelImage, c: Point, r: number, width: number, rgb: Rgb) {
  const pts = Array.from({ length: 241 }, (_, i) => at(c, (i * TAU) / 240, r));
  strokePolyline(img, pts, width, rgb);
}

// Pixels within `tol` (per channel) of a color: a series mask.
const colorMask =
  (img: PixelImage, rgb: Rgb, tol = 60): PixelMask =>
  (x, y) => {
    const i = (y * img.width + x) * 4;
    return Math.max(...rgb.map((v, k) => Math.abs(img.data[i + k] - v))) < tol;
  };

test('unwrapPolar: a marker lands on its (θ, r) and maps back to the page', () => {
  const img = makeImage(300, 300);
  const c = { x: 150.5, y: 149.5 };
  const p = at(c, 2.2, 90);
  drawMarker(img, p, 9, 'circle', [200, 0, 0]);
  const u = unwrapPolar(img, c, 120);
  assert.equal(u.image.height, 120);
  assert.ok(Math.abs(u.image.width * u.dTheta - TAU) < 1e-9);
  // Centroid of the red raster pixels, weighted by redness.
  let w = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < u.image.height; y++)
    for (let x = 0; x < u.image.width; x++) {
      const v = 255 - u.image.data[(y * u.image.width + x) * 4 + 1];
      w += v;
      sx += v * (x + 0.5);
      sy += v * (y + 0.5);
    }
  const q = u.rasterToPage({ x: sx / w, y: sy / w });
  assert.ok(Math.hypot(q.x - p.x, q.y - p.y) < 0.6, JSON.stringify([q, p]));
  const back = u.pageToRaster(p);
  assert.ok(Math.abs(back.x * u.dTheta - 2.2) < 1e-9 && Math.abs(back.y - 90) < 1e-9);
  const tp = u.toPage(-0.5, 10);
  assert.ok(Math.abs(u.fromPage(tp).theta - (TAU - 0.5)) < 1e-9);
  // overlap repeats columns past the full turn.
  assert.ok(unwrapPolar(img, c, 120, { overlap: 0.5 }).image.width > u.image.width);
});

test('radar: findSpokes finds the 6 spokes, detectRadar the vertices of 2 series', () => {
  const img = makeImage(420, 420);
  const c = { x: 210.5, y: 209.5 };
  const R = 160;
  const spokes = Array.from({ length: 6 }, (_, k) => -Math.PI / 2 + (k * TAU) / 6);
  for (const r of [40, 80, 120, 160]) circle(img, c, r, 1, GRID);
  for (const a of spokes) strokePolyline(img, [c, at(c, a, R)], 1, GRID);
  const blue: Rgb = [31, 119, 180];
  const orange: Rgb = [255, 127, 14];
  const s1 = [120, 60, 150, 90, 30, 140];
  const s2 = [70, 130, 45, 110, 155, 50];
  strokePolyline(
    img,
    [...spokes, spokes[0]].map((a, k) => at(c, a, s1[k % 6])),
    2,
    blue,
  );
  strokePolyline(
    img,
    [...spokes, spokes[0]].map((a, k) => at(c, a, s2[k % 6])),
    1.5,
    orange,
  );
  for (const [k, a] of spokes.entries()) drawMarker(img, at(c, a, s2[k]), 6, 'circle', orange);

  const found = findSpokes(img, c, R);
  assert.equal(found.length, 6, String(found));
  for (const a of spokes) assert.ok(Math.min(...found.map((f) => Math.abs(angleDiff(f, a)))) < 0.3 * DEG);

  const r1 = detectRadar(img, c, spokes, colorMask(img, blue), R + 10);
  const r2 = detectRadar(img, c, spokes, colorMask(img, orange), R + 10);
  // Within a px: chord middles lose a few anti-aliased pixels where the series crosses the grid.
  s1.forEach((r, k) => assert.ok(Math.abs(r1[k]! - r) < 1.2, `blue ${k}: ${r1[k]} vs ${r}`));
  s2.forEach((r, k) => assert.ok(Math.abs(r2[k]! - r) < 1.2, `orange ${k}: ${r2[k]} vs ${r}`));
});

test('detectRadar: a hairline series between the sampled rays still gives its vertices', () => {
  const img = makeImage(300, 300);
  const c = { x: 150, y: 150 };
  const spokes = Array.from({ length: 5 }, (_, k) => 0.1 + (k * TAU) / 5);
  const s = [100, 60, 120, 80, 110];
  const green: Rgb = [0, 150, 0];
  strokePolyline(
    img,
    [...spokes, spokes[0]].map((a, k) => at(c, a, s[k % 5])),
    1,
    green,
  );
  // A mask that loses the line right at the vertices (a broken stroke).
  const near = colorMask(img, green, 110);
  const vertices = spokes.map((a, k) => at(c, a, s[k]));
  const mask: PixelMask = (x, y) => near(x, y) && vertices.every((v) => Math.hypot(x + 0.5 - v.x, y + 0.5 - v.y) > 3);
  const r = detectRadar(img, c, spokes, mask, 140);
  s.forEach((v, k) => assert.ok(Math.abs(r[k]! - v) < 1.5, `${k}: ${r[k]} vs ${v}`));
  assert.deepEqual(
    detectRadar(img, c, [0.1], () => false, 140),
    [null],
  );
});

test('detectRose: 8 bins with grid circles over them, and a stacked series by its mask', () => {
  const img = makeImage(420, 420);
  const c = { x: 210, y: 210.5 };
  const bin = TAU / 8;
  const mids = Array.from({ length: 8 }, (_, k) => -Math.PI / 2 + k * bin);
  const inner = [60, 110, 90, 30, 150, 75, 0, 120];
  const outer = [30, 20, 40, 25, 0, 35, 50, 10];
  const blue: Rgb = [31, 119, 180];
  const orange: Rgb = [255, 127, 14];
  mids.forEach((m, k) => {
    if (inner[k]) fillWedge(img, c, 0, inner[k], m - bin / 2 + 0.02, m + bin / 2 - 0.02, blue);
    if (outer[k]) fillWedge(img, c, inner[k], inner[k] + outer[k], m - bin / 2 + 0.02, m + bin / 2 - 0.02, orange);
  });
  for (const r of [50, 100, 150, 200]) circle(img, c, r, 1, GRID);
  const all = detectRose(img, c, mids, bin, undefined, 205);
  mids.forEach((_, k) => {
    const w = all[k]!;
    assert.ok(w, `bin ${k}`);
    assert.ok(Math.abs(w.r1 - (inner[k] + outer[k])) < 1, `bin ${k}: ${JSON.stringify(w)}`);
    assert.equal(w.r0, 0);
  });
  const top = detectRose(img, c, mids, bin, colorMask(img, orange), 205);
  mids.forEach((_, k) => {
    if (!outer[k]) return assert.equal(top[k], null);
    const w = top[k]!;
    assert.ok(Math.abs(w.r0 - inner[k]) < 1 && Math.abs(w.r1 - inner[k] - outer[k]) < 1, `${k}: ${JSON.stringify(w)}`);
  });
});
