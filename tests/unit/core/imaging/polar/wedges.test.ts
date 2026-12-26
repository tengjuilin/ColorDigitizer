import assert from 'node:assert/strict';
import { fillRect, fillWedge, strokePolyline } from '@tests/helpers/chart-paint.ts';
import { makeImage } from '@tests/helpers/images.ts';
import { test } from 'vitest';
import { angleDiff, normAngle, TAU } from '@/core/imaging/polar/angles.ts';
import { refineCircle } from '@/core/imaging/polar/circle.ts';
import { detectWedges, slicePercents } from '@/core/imaging/polar/wedges.ts';
import type { PixelImage, Point, Rgb } from '@/shared/types/index.ts';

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

test('detectWedges: pale neighbours a few ΔE apart stay apart, touching or with a thin white separator', () => {
  // pie-8's grays (#d5dbde, #e8eef0, #f7fdff: about 4 ΔE2000 apart) and donut-8's #f5f5f5 next to #dfdfdf.
  const PALE: Rgb[] = [
    [0x04, 0x4b, 0xe0],
    [0xa6, 0xb0, 0xb6],
    [0xd5, 0xdb, 0xde],
    [0xe8, 0xee, 0xf0],
    [0xf7, 0xfd, 0xff],
  ];
  const shares = [0.63, 0.2, 0.08, 0.06, 0.03];
  for (const sep of [0, 1]) {
    const img = makeImage(400, 400);
    const c = { x: 200.5, y: 200.5 };
    const bounds = paintRing(img, c, 0, 150, shares, { sep, colors: PALE });
    assert.ok(check(detectWedges(img, c, { r0: 0, r1: 150 }), bounds, shares) < 0.7, `sep ${sep}`);
  }
});

test('detectWedges: a slice shaded slowly across its sweep stays one slice', () => {
  // Red from 120 to 150 over 120° (a shaded pie), painted per pixel: no flat step, so no split.
  const img = makeImage(400, 400);
  const c = { x: 200.5, y: 200.5 };
  const start = -Math.PI / 2;
  fillWedge(img, c, 0, 150, start, start + TAU, [44, 160, 44]);
  fillWedge(img, c, 0, 150, start, start + 120 * DEG, [120, 40, 40]);
  for (let y = 0; y < 400; y++)
    for (let x = 0; x < 400; x++) {
      const i = (y * 400 + x) * 4;
      if (img.data[i] !== 120) continue;
      const t = (((Math.atan2(y + 0.5 - c.y, x + 0.5 - c.x) - start) % TAU) + TAU) % TAU;
      img.data[i] = 120 + Math.round((t / (120 * DEG)) * 30);
    }
  const w = detectWedges(img, c, { r0: 0, r1: 150 });
  assert.equal(w.length, 2, JSON.stringify(slicePercents(w)));
});

test('detectWedges: an exploded pie’s gaps are not slices; a white slice drawn with outlines is', () => {
  // As pie-4: each slice moved 6 px out along its middle, leaving parallel-sided white gaps about 10 px wide.
  const img = makeImage(500, 500);
  const c = { x: 250.5, y: 250.5 };
  const shares = [0.3, 0.25, 0.2, 0.15, 0.1];
  let a = -Math.PI / 2;
  shares.forEach((s, i) => {
    const mid = a + (s * TAU) / 2;
    fillWedge(img, { x: c.x + 6 * Math.cos(mid), y: c.y + 6 * Math.sin(mid) }, 0, 200, a, a + s * TAU, COLORS[i]);
    a += s * TAU;
  });
  const w = detectWedges(img, c, { r0: 0, r1: 206 });
  assert.equal(w.length, 5, JSON.stringify(slicePercents(w)));
  const pct = slicePercents(w).sort((p, q) => q - p);
  shares.forEach((s, i) => assert.ok(Math.abs(pct[i] - s * 100) < 0.6, `${pct}`));

  // A white slice between dark outlines widens with the radius: it stays a slice.
  const img2 = makeImage(500, 500);
  const white: Rgb = [255, 255, 255];
  const bounds = paintRing(img2, c, 0, 200, [0.4, 0.25, 0.35], {
    sep: 1,
    sepRgb: [60, 60, 60],
    colors: [COLORS[0], white, COLORS[2]],
  });
  assert.ok(check(detectWedges(img2, c, { r0: 0, r1: 200 }), bounds, [0.4, 0.25, 0.35]) < 0.7);
});

test('detectWedges: wedges of 0.5% between black outlines are found (pie-13)', () => {
  // Black outlines 1 px wide leave each 0.5% wedge (1.8°, ~3 px at the middle circle) without a pure sample at
  // ~1 px steps; the committed code merged all five into their neighbours.
  const img = makeImage(480, 480);
  const c = { x: 240.4, y: 239.8 };
  const colors: Rgb[] = [
    COLORS[0],
    COLORS[1],
    [0, 0, 0],
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 0, 255],
    COLORS[2],
  ];
  const shares = [0.6, 0.365, 0.005, 0.005, 0.005, 0.005, 0.005, 0.01];
  paintRing(img, c, 0, 200, shares, { sep: 1, sepRgb: [0, 0, 0], colors });
  const w = detectWedges(img, c, { r0: 0, r1: 200 });
  assert.equal(w.length, shares.length, JSON.stringify(slicePercents(w)));
  const pct = slicePercents(w);
  for (const s of shares)
    assert.ok(
      pct.some((p) => Math.abs(p - s * 100) < 0.3),
      `${s} in ${pct}`,
    );
});

test('detectWedges: slivers blended between two slices are part of their boundary (donut-6)', () => {
  // Two 1° wedges at 30% and 60% of the way from red to purple, as a soft anti-aliased edge leaves them.
  const img = makeImage(480, 480);
  const c = { x: 240.4, y: 239.8 };
  const red: Rgb = [192, 82, 82];
  const purple: Rgb = [128, 106, 161];
  const mix = (f: number) => red.map((v, i) => Math.round(v + f * (purple[i] - v))) as Rgb;
  const shares = [0.3, 1 / 360, 1 / 360, 0.25, 0.45 - 2 / 360];
  paintRing(img, c, 0, 200, shares, { colors: [red, mix(0.3), mix(0.6), purple, COLORS[0]] });
  const pct = slicePercents(detectWedges(img, c, { r0: 0, r1: 200 }));
  assert.equal(pct.length, 3, `${pct}`);
  assert.ok(pct.some((p) => Math.abs(p - 30.28) < 0.4) && pct.some((p) => Math.abs(p - 25.28) < 0.4), `${pct}`);
});

test('detectWedges: one color all round is a single slice; slicePercents', () => {
  const img = makeImage(200, 200);
  fillWedge(img, { x: 100, y: 100 }, 0, 80, 0, TAU, [200, 30, 30]);
  const w = detectWedges(img, { x: 100, y: 100 }, { r0: 0, r1: 80 });
  assert.equal(w.length, 1);
  assert.deepEqual(slicePercents(w), [100]);
  assert.deepEqual(slicePercents([{ a0: 6, a1: 6 + Math.PI / 2 }]), [25]);
});

test('detectWedges: a dark label read as two blends does not split its pale slice', () => {
  // As pie-5's black "28%" on yellow: two short pieces, each a blend of the slice with black, between its halves.
  const img = makeImage(400, 400);
  const c = { x: 200.5, y: 200.5 };
  const shares = [0.3, 0.3, 0.4];
  const colors: Rgb[] = [
    [255, 192, 0],
    [91, 155, 212],
    [236, 124, 49],
  ];
  const bounds = paintRing(img, c, 0, 150, shares, { colors });
  // The middle of the first slice (from 12 o'clock clockwise, 54°), at 50–110 px from the center.
  const t = -Math.PI / 2 + 0.15 * TAU;
  const at = (rho: number, d: number) => ({
    x: c.x + rho * Math.cos(t) - d * Math.sin(t),
    y: c.y + rho * Math.sin(t) + d * Math.cos(t),
  });
  for (let rho = 50; rho < 110; rho += 0.5)
    for (let d = -6; d < 6; d += 0.5) {
      const p = at(rho, d);
      const shade: Rgb = d < 0 ? [212, 160, 0] : [217, 187, 0];
      fillRect(
        img,
        { x0: Math.floor(p.x), y0: Math.floor(p.y), x1: Math.floor(p.x) + 1, y1: Math.floor(p.y) + 1 },
        shade,
      );
    }
  assert.ok(check(detectWedges(img, c, { r0: 0, r1: 150 }), bounds, shares) < 0.5);
});
