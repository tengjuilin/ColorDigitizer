import assert from 'node:assert/strict';
import { fillRect, fillWedge, strokePolyline } from '@tests/helpers/chart-paint.ts';
import { makeImage } from '@tests/helpers/images.ts';
import { test } from 'vitest';
import { circleFromEdge, findRings, refineCircle } from '@/core/imaging/polar/circle.ts';
import type { PixelImage, Point, Rgb } from '@/shared/types/index.ts';

const C: Point = { x: 250.3, y: 240.7 };
const COLORS: Rgb[] = [
  [31, 119, 180],
  [255, 127, 14],
  [44, 160, 44],
  [214, 39, 40],
  [148, 103, 189],
];
const WHITE: Rgb = [255, 255, 255];

// Slices of a ring from 12 o'clock clockwise, with white separators `sep` px wide (0: none).
function paintRing(
  img: PixelImage,
  c: Point,
  r0: number,
  r1: number,
  shares: number[],
  sep: number,
  start = -Math.PI / 2,
) {
  let a = start;
  const bounds: number[] = [];
  shares.forEach((s, i) => {
    const b = a + s * 2 * Math.PI;
    fillWedge(img, c, r0, r1, a, b, COLORS[i % COLORS.length]);
    bounds.push(a);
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
        WHITE,
      );
}

const SHARES = [0.4, 0.25, 0.2, 0.13, 0.02];

test('refineCircle: a pie with white separators from a rough center, no radius', () => {
  const img = makeImage(500, 500);
  paintRing(img, C, 0, 180, SHARES, 2);
  const fit = refineCircle(img, { center: { x: C.x + 9, y: C.y - 6 } });
  assert.ok(fit);
  assert.ok(Math.hypot(fit.center.x - C.x, fit.center.y - C.y) < 0.3, JSON.stringify(fit));
  assert.ok(Math.abs(fit.r - 180) < 0.5, String(fit.r));
  assert.equal(fit.rIn, 0);
  assert.ok(fit.residual < 0.5);
});

test('refineCircle: a donut gives the hole radius', () => {
  const img = makeImage(500, 500);
  paintRing(img, C, 100, 180, SHARES, 2);
  const fit = refineCircle(img, { center: { x: C.x - 5, y: C.y + 5 }, r: 160 });
  assert.ok(fit);
  assert.ok(Math.hypot(fit.center.x - C.x, fit.center.y - C.y) < 0.3, JSON.stringify(fit));
  assert.ok(Math.abs(fit.r - 180) < 0.5);
  assert.ok(Math.abs(fit.rIn - 100) < 0.7, String(fit.rIn));
});

test('refineCircle: labels and leader lines outside the pie are ignored', () => {
  const img = makeImage(600, 600);
  const c = { x: 300.5, y: 300.5 };
  paintRing(img, c, 0, 160, SHARES, 0);
  // Leader lines from the edge out to label blocks (text), all around.
  for (const deg of [-60, -10, 40, 95, 150, 200, 260]) {
    const t = (deg * Math.PI) / 180;
    const p0 = { x: c.x + 158 * Math.cos(t), y: c.y + 158 * Math.sin(t) };
    const p1 = { x: c.x + 205 * Math.cos(t), y: c.y + 205 * Math.sin(t) };
    strokePolyline(img, [p0, p1], 1.2, [60, 60, 60]);
    fillRect(img, { x0: p1.x - 25, y0: p1.y - 7, x1: p1.x + 25, y1: p1.y + 7 }, [20, 20, 20]);
  }
  // A title above the pie.
  fillRect(img, { x0: 220, y0: 100, x1: 380, y1: 125 }, [0, 0, 0]);
  const fit = refineCircle(img, { center: { x: 310, y: 290 }, r: 150 });
  assert.ok(fit);
  assert.ok(Math.hypot(fit.center.x - c.x, fit.center.y - c.y) < 0.3, JSON.stringify(fit));
  assert.ok(Math.abs(fit.r - 160) < 0.5, String(fit.r));
});

test('refineCircle: nothing round under the guess gives null', () => {
  assert.equal(refineCircle(makeImage(100, 100), { center: { x: 50, y: 50 } }), null);
});

test('findRings: two nested rings with a white gap, and rings that touch', () => {
  const img = makeImage(500, 500);
  paintRing(img, C, 60, 120, [0.5, 0.3, 0.2], 1.5);
  paintRing(img, C, 125, 185, SHARES, 1.5, -1);
  const rings = findRings(img, C, 200);
  assert.equal(rings.length, 2, JSON.stringify(rings));
  const want = [
    [60, 120],
    [125, 185],
  ];
  rings.forEach((r, i) => {
    assert.ok(Math.abs(r.r0 - want[i][0]) < 1 && Math.abs(r.r1 - want[i][1]) < 1, JSON.stringify(rings));
  });

  const touch = makeImage(500, 500);
  paintRing(touch, C, 0, 100, [0.5, 0.5], 0);
  paintRing(touch, C, 100, 170, [0.15, 0.35, 0.3, 0.2], 0, 0.3);
  const t = findRings(touch, C, 190);
  assert.equal(t.length, 2, JSON.stringify(t));
  assert.equal(t[0].r0, 0);
  assert.ok(
    Math.abs(t[0].r1 - 100) < 1 && Math.abs(t[1].r0 - 100) < 1 && Math.abs(t[1].r1 - 170) < 1,
    JSON.stringify(t),
  );
});

test('findRings: a pie with separators is one ring from the center', () => {
  const img = makeImage(500, 500);
  paintRing(img, C, 0, 180, SHARES, 2);
  const rings = findRings(img, C, 200);
  assert.equal(rings.length, 1, JSON.stringify(rings));
  assert.equal(rings[0].r0, 0);
  assert.ok(Math.abs(rings[0].r1 - 180) < 1);
});

test('circleFromEdge: a donut with text in its hole and a legend beside it, from an off-center click', () => {
  // As donut-6: dark text across the hole and legend swatches just right of the ring. A center click a third of
  // the radius up and right, an edge click on the far (left) side.
  const img = makeImage(700, 500);
  paintRing(img, C, 90, 170, SHARES, 2);
  const DARK: Rgb = [20, 20, 20];
  for (let x = -60; x < 60; x += 6) fillRect(img, { x0: C.x + x, y0: C.y - 14, x1: C.x + x + 3, y1: C.y - 2 }, DARK);
  for (let x = -14; x < 14; x += 6) fillRect(img, { x0: C.x + x, y0: C.y + 6, x1: C.x + x + 3, y1: C.y + 22 }, DARK);
  for (let k = 0; k < 6; k++)
    fillRect(img, { x0: C.x + 200, y0: C.y - 90 + 30 * k, x1: C.x + 212, y1: C.y - 78 + 30 * k }, COLORS[k % 5]);
  const click = { x: C.x + 40, y: C.y - 38 };
  const fit = circleFromEdge(img, click, { x: C.x - 169, y: C.y + 3 });
  assert.ok(fit);
  assert.ok(Math.hypot(fit.center.x - C.x, fit.center.y - C.y) < 0.5, JSON.stringify(fit));
  assert.ok(Math.abs(fit.r - 170) < 0.6, String(fit.r));
  assert.ok(Math.abs(fit.rIn - 90) < 1, String(fit.rIn));
  // An edge click off any circle gives none.
  assert.equal(circleFromEdge(img, click, { x: C.x + 260, y: C.y + 200 }), null);
});
