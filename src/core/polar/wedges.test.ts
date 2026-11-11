import assert from 'node:assert/strict';
import { test } from 'vitest';
import { fillRect, fillWedge, strokePolyline } from '../../testing/chart-paint.ts';
import { makeImage } from '../../testing/helpers.ts';
import type { PixelImage, Point, Rgb } from '../../types/index.ts';
import { angleDiff, normAngle, TAU } from './angles.ts';
import { refineCircle } from './circle.ts';
import { detectWedges, slicePercents } from './wedges.ts';

const COLORS: Rgb[] = [
  [31, 119, 180],
  [255, 127, 14],
  [44, 160, 44],
  [214, 39, 40],
  [148, 103, 189],
  [140, 86, 75],
];
const DEG = Math.PI / 180;

// Slices of a ring from `start` clockwise with separators `sep` px wide in `sepRgb` (0: none); returns the
// boundaries' page angles.
function paintRing(
  img: PixelImage,
  c: Point,
  r0: number,
  r1: number,
  shares: number[],
  { sep = 0, sepRgb = [255, 255, 255] as Rgb, start = -Math.PI / 2, colors = COLORS } = {},
) {
  let a = start;
  const bounds: number[] = [];
  shares.forEach((s, i) => {
    const b = a + s * TAU;
    fillWedge(img, c, r0, r1, a, b, colors[i % colors.length]);
    bounds.push(normAngle(a));
    a = b;
  });
  if (sep)
    for (const t of bounds)
      strokePolyline(
        img,
        [
          { x: c.x + r0 * Math.cos(t), y: c.y + r0 * Math.sin(t) },
          { x: c.x + (r1 + 1) * Math.cos(t), y: c.y + (r1 + 1) * Math.sin(t) },
        ],
        sep,
        sepRgb,
      );
  return bounds;
}

// Largest error (degrees) between the detected slice starts and the painted boundaries, and the colors in order.
function check(wedges: { a0: number; a1: number; rgb: Rgb }[], bounds: number[], shares: number[]) {
  assert.equal(wedges.length, bounds.length, JSON.stringify(wedges));
  let worst = 0;
  for (const w of wedges) worst = Math.max(worst, Math.min(...bounds.map((b) => Math.abs(angleDiff(w.a0, b)))));
  const total = wedges.reduce((s, w) => s + w.a1 - w.a0, 0);
  assert.ok(Math.abs(total - TAU) < 1e-9);
  const pct = slicePercents(wedges);
  assert.ok(Math.abs(pct.reduce((s, p) => s + p, 0) - 100) < 1e-9);
  // Each painted share is found within 0.5° of arc.
  for (const s of shares)
    assert.ok(
      pct.some((p) => Math.abs(p - s * 100) < (0.5 / 360) * 100 * 2),
      `${s} in ${pct}`,
    );
  return worst / DEG;
}

const SHARES = [0.4, 0.25, 0.2, 0.13, 0.02];

test('detectWedges: a pie of 5 slices with white separators, incl. a 2% slice, within 0.5°', () => {
  const img = makeImage(480, 480);
  const c = { x: 240.4, y: 239.8 };
  const bounds = paintRing(img, c, 0, 200, SHARES, { sep: 2 });
  const worst = check(detectWedges(img, c, { r0: 0, r1: 200 }), bounds, SHARES);
  assert.ok(worst < 0.5, String(worst));
});

test('detectWedges: from the circle refineCircle finds, slices with dark separators and printed labels', () => {
  const img = makeImage(480, 480);
  const c = { x: 240.4, y: 239.8 };
  const shares = [0.31, 0.27, 0.22, 0.15, 0.03, 0.02];
  const bounds = paintRing(img, c, 0, 200, shares, { sep: 1, sepRgb: [30, 30, 30], start: 0.4 });
  // Percent labels printed inside the big slices at 0.6 r, white and black.
  let a = 0.4;
  shares.forEach((s, i) => {
    const m = a + (s * TAU) / 2;
    a += s * TAU;
    if (s < 0.1) return;
    const p = { x: c.x + 120 * Math.cos(m), y: c.y + 120 * Math.sin(m) };
    fillRect(img, { x0: p.x - 18, y0: p.y - 7, x1: p.x + 18, y1: p.y + 7 }, i % 2 ? [255, 255, 255] : [0, 0, 0]);
  });
  const fit = refineCircle(img, { center: { x: 236, y: 244 } });
  assert.ok(fit);
  const worst = check(detectWedges(img, fit.center, { r0: 0, r1: fit.r }), bounds, shares);
  assert.ok(worst < 0.5, String(worst));
});

test('detectWedges: slices that touch with no separator', () => {
  const img = makeImage(480, 480);
  const c = { x: 240, y: 240 };
  const bounds = paintRing(img, c, 0, 200, SHARES, { start: 1 });
  const wedges = detectWedges(img, c, { r0: 0, r1: 200 });
  const worst = check(wedges, bounds, SHARES);
  assert.ok(worst < 0.5, String(worst));
  // Colors come back as painted.
  for (const w of wedges)
    assert.ok(
      COLORS.some((k) => k.every((v, i) => Math.abs(v - w.rgb[i]) <= 2)),
      String(w.rgb),
    );
});

test('detectWedges: a donut ring and the two rings of a nested donut', () => {
  const img = makeImage(480, 480);
  const c = { x: 240.5, y: 240.5 };
  const inner = [0.5, 0.3, 0.2];
  const outer = [0.15, 0.1, 0.25, 0.05, 0.3, 0.15];
  const bi = paintRing(img, c, 60, 120, inner, { sep: 1.5 });
  const bo = paintRing(img, c, 125, 200, outer, { sep: 1.5, start: -1.2, colors: [...COLORS].reverse() });
  assert.ok(check(detectWedges(img, c, { r0: 60, r1: 120 }), bi, inner) < 0.5);
  assert.ok(check(detectWedges(img, c, { r0: 125, r1: 200 }), bo, outer) < 0.5);
});

test('detectWedges: a light label across most of a donut ring does not split its slice', () => {
  const img = makeImage(480, 480);
  const c = { x: 240.5, y: 240.5 };
  const shares = [0.5, 0.1, 0.38, 0.02];
  const bounds = paintRing(img, c, 90, 180, shares, { sep: 1 });
  // A white label in the middle of the first (blue) slice, across 3 of the 5 sampled circles, so their median is
  // the blend of white and blue that anti-aliased text gives (as donut.png's "49.4%" reads in the browser).
  const mid = -Math.PI / 2 + 0.25 * TAU;
  const p = { x: c.x + 135 * Math.cos(mid), y: c.y + 135 * Math.sin(mid) };
  fillRect(img, { x0: p.x - 25, y0: p.y - 4, x1: p.x + 25, y1: p.y + 4 }, [174, 206, 228]);
  assert.ok(check(detectWedges(img, c, { r0: 90, r1: 180 }), bounds, shares) < 0.5);
});

test('detectWedges: thin white label strokes in the middle of a ring do not split their slice', () => {
  // As donut-1's bold white "49%": strokes 2 px wide with slice color between them (no clean run of either), over
  // the middle circles only; the ring's inner and outer edges stay blue, so the gap is no separator.
  const img = makeImage(480, 480);
  const c = { x: 240.5, y: 240.5 };
  const shares = [0.5, 0.25, 0.25];
  const bounds = paintRing(img, c, 90, 180, shares, { sep: 1 });
  const p = { x: c.x + 135, y: c.y }; // the middle of the first slice (it starts at 12 o'clock)
  for (let y = -16; y < 16; y += 4)
    fillRect(img, { x0: p.x - 14, y0: p.y + y, x1: p.x + 14, y1: p.y + y + 2 }, [255, 255, 255]);
  assert.ok(check(detectWedges(img, c, { r0: 90, r1: 180 }), bounds, shares) < 0.5);
});

test('detectWedges: two neighbouring slices of one color stay apart when a separator splits them', () => {
  const img = makeImage(300, 300);
  const c = { x: 150, y: 150 };
  const blue: Rgb = [31, 119, 180];
  const bounds = paintRing(img, c, 0, 120, [0.3, 0.3, 0.4], { sep: 2, colors: [blue, blue, [255, 127, 14]] });
  assert.ok(check(detectWedges(img, c, { r0: 0, r1: 120 }), bounds, [0.3, 0.3, 0.4]) < 0.5);
});

test('detectWedges: one color all round is a single slice; slicePercents', () => {
  const img = makeImage(200, 200);
  fillWedge(img, { x: 100, y: 100 }, 0, 80, 0, TAU, [200, 30, 30]);
  const w = detectWedges(img, { x: 100, y: 100 }, { r0: 0, r1: 80 });
  assert.equal(w.length, 1);
  assert.deepEqual(slicePercents(w), [100]);
  assert.deepEqual(slicePercents([{ a0: 6, a1: 6 + Math.PI / 2 }]), [25]);
});
