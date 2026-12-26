import assert from 'node:assert/strict';
import {
  drawAxis,
  drawErrorBar,
  drawMarker,
  fillRect,
  fillWedge,
  markerPolygon,
  strokePolyline,
  strokeRect,
} from '@tests/helpers/chart-paint.ts';
import { makeImage } from '@tests/helpers/images.ts';
import { test } from 'vitest';
import type { PixelImage } from '@/shared/types/index.ts';

const BLACK = [0, 0, 0];
const close = (a: number, b: number, eps: number) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
// Darkness of a pixel on white, 0 (white) to 1 (black), from the red channel.
const ink = (img: PixelImage, x: number, y: number) => 1 - img.data[(y * img.width + x) * 4] / 255;
// Total ink (≈ area in px) and its centroid in page coordinates.
function inkStats(img: PixelImage) {
  let area = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      const a = ink(img, x, y);
      area += a;
      sx += a * (x + 0.5);
      sy += a * (y + 0.5);
    }
  return { area, cx: sx / area, cy: sy / area };
}

test('fillRect covers fractional edges partly', () => {
  const img = makeImage(12, 8);
  fillRect(img, { x0: 2, y0: 2, x1: 6.5, y1: 4 }, BLACK);
  assert.equal(ink(img, 3, 3), 1);
  close(ink(img, 6, 3), 0.5, 0.01);
  assert.equal(ink(img, 7, 3), 0);
  assert.equal(ink(img, 3, 4), 0);
  close(inkStats(img).area, 9, 0.05);
});

test('strokeRect outlines with the stroke centered on the edges', () => {
  const img = makeImage(30, 30);
  strokeRect(img, { x0: 5, y0: 5, x1: 25, y1: 20 }, 2, BLACK);
  assert.equal(ink(img, 4, 10), 1);
  assert.equal(ink(img, 5, 10), 1);
  assert.equal(ink(img, 6, 10), 0);
  assert.equal(ink(img, 15, 12), 0);
  assert.equal(ink(img, 15, 20), 1);
  close(inkStats(img).area, 22 * 17 - 18 * 13, 0.5);
});

test('a filled circle covers πr² and is anti-aliased', () => {
  const img = makeImage(60, 60);
  drawMarker(img, { x: 30, y: 30 }, 20, 'circle', BLACK);
  const { area, cx, cy } = inkStats(img);
  assert.ok(Math.abs(area - Math.PI * 100) / (Math.PI * 100) < 0.03, `area ${area}`);
  close(cx, 30, 0.05);
  close(cy, 30, 0.05);
  // Some edge pixels are partly covered.
  let partial = 0;
  for (let x = 0; x < 60; x++)
    for (let y = 0; y < 60; y++) if (ink(img, x, y) > 0.05 && ink(img, x, y) < 0.95) partial++;
  assert.ok(partial > 20, `${partial} partial pixels`);
});

test('a hollow circle is white inside and dark on the outline', () => {
  const img = makeImage(40, 40);
  drawMarker(img, { x: 20, y: 20 }, 20, 'circle', BLACK, { hollow: true, lineWidth: 2 });
  assert.equal(ink(img, 20, 20), 0);
  assert.ok(ink(img, 29, 19) > 0.4 && ink(img, 29, 20) > 0.4);
  close(inkStats(img).area, 2 * Math.PI * 10 * 2, 4);
});

test('marker shapes: square area, triangle centroid at the center, cross and plus', () => {
  let img = makeImage(40, 40);
  drawMarker(img, { x: 20, y: 20 }, 10, 'square', BLACK);
  close(inkStats(img).area, 100, 0.5);

  img = makeImage(40, 40);
  drawMarker(img, { x: 20, y: 20 }, 16, 'triangle-up', BLACK);
  const up = inkStats(img);
  close(up.cx, 20, 0.1);
  close(up.cy, 20, 0.1);
  // The apex is up: the top row of ink is narrow, the bottom row wide.
  assert.ok(ink(img, 20, 13) > 0.3 && ink(img, 15, 13) === 0);
  assert.ok(ink(img, 14, 23) > 0.5);
  const tri = markerPolygon({ x: 20, y: 20 }, 16, 'triangle-down');
  assert.ok(tri[0].y > 20);

  img = makeImage(40, 40);
  drawMarker(img, { x: 20, y: 20 }, 12, 'diamond', BLACK);
  close(inkStats(img).area, 72, 1); // a square with diagonals of 12 px

  img = makeImage(40, 40);
  drawMarker(img, { x: 20, y: 20 }, 12, 'plus', BLACK, { lineWidth: 2 });
  assert.equal(ink(img, 19, 19), 1);
  assert.equal(ink(img, 15, 15), 0);
  assert.ok(ink(img, 14, 19) > 0.9);

  img = makeImage(40, 40);
  drawMarker(img, { x: 20, y: 20 }, 12, 'cross', BLACK, { lineWidth: 2 });
  assert.ok(ink(img, 19, 19) > 0.9);
  assert.ok(ink(img, 15, 15) > 0.5);
  assert.equal(ink(img, 15, 19), 0);
});

test('a wedge from 0 to π/2 covers the lower-right quarter disc', () => {
  const img = makeImage(60, 60);
  fillWedge(img, { x: 30, y: 30 }, 0, 20, 0, Math.PI / 2, BLACK);
  const { area, cx, cy } = inkStats(img);
  assert.ok(Math.abs(area - Math.PI * 100) / (Math.PI * 100) < 0.03, `area ${area}`);
  assert.ok(cx > 35 && cy > 35);
  assert.equal(ink(img, 25, 35), 0);
  assert.equal(ink(img, 35, 25), 0);
  // A ring (donut) wedge going all the way round.
  const ring = makeImage(60, 60);
  fillWedge(ring, { x: 30, y: 30 }, 10, 20, 1, 1 + 2 * Math.PI, BLACK);
  const r = inkStats(ring);
  assert.ok(Math.abs(r.area - Math.PI * 300) / (Math.PI * 300) < 0.03);
  assert.equal(ink(ring, 30, 30), 0);
  // Wrapping past 2π: from 3π/2 (up) to 5π/2 (down) covers the right half.
  const half = makeImage(60, 60);
  fillWedge(half, { x: 30, y: 30 }, 0, 20, 1.5 * Math.PI, 2.5 * Math.PI, BLACK);
  assert.ok(inkStats(half).cx > 35);
});

test('strokePolyline: solid area and dash gaps along the arc length', () => {
  let img = makeImage(80, 80);
  strokePolyline(
    img,
    [
      { x: 10, y: 10 },
      { x: 70, y: 70 },
    ],
    2,
    BLACK,
  );
  close(inkStats(img).area, 60 * Math.SQRT2 * 2, 7); // 4 × 4 subsamples quantize a diagonal band by a few %

  img = makeImage(80, 20);
  strokePolyline(
    img,
    [
      { x: 10, y: 10 },
      { x: 40, y: 10 },
      { x: 60, y: 10 },
    ],
    2,
    BLACK,
    { dash: [6, 4] },
  );
  // 50 px of 6 on / 4 off: dashes start at 10, 20, 30, 40, 50.
  const row = Array.from({ length: 80 }, (_, x) => ink(img, x, 9) > 0.5);
  const starts = row.flatMap((on, x) => (on && !row[x - 1] ? [x] : []));
  assert.deepEqual(starts, [10, 20, 30, 40, 50]);
  assert.equal(ink(img, 17, 9), 0);
  assert.equal(ink(img, 12, 9), 1);
});

test('drawAxis: line, outward and inward ticks, minor ticks half as long', () => {
  const img = makeImage(100, 40);
  drawAxis(img, { side: 'bottom', from: 10, to: 90, at: 20, ticks: [10, 50, 90], minor: [30], tickLen: 6, width: 2 });
  assert.equal(ink(img, 60, 19), 1);
  assert.equal(ink(img, 60, 21), 0);
  assert.equal(ink(img, 50, 25), 1); // tick below the line
  assert.equal(ink(img, 50, 18), 0);
  assert.equal(ink(img, 30, 22), 1);
  assert.equal(ink(img, 30, 25), 0); // minor tick is 3 px
  assert.equal(ink(img, 9, 20), 1); // square end
  const left = makeImage(40, 100);
  drawAxis(left, { side: 'left', from: 10, to: 90, at: 20.5, ticks: [50.5], tickLen: 5, inward: true });
  assert.equal(ink(left, 20, 70), 1);
  assert.equal(ink(left, 23, 50), 1); // inward: to the right
  assert.equal(ink(left, 17, 50), 0);
});

test('drawErrorBar draws the whisker and caps', () => {
  const img = makeImage(40, 60);
  drawErrorBar(img, { x: 20, y: 30 }, 50, 10, { cap: 10, width: 2 });
  assert.equal(ink(img, 20, 30), 1);
  assert.equal(ink(img, 16, 10), 1);
  assert.equal(ink(img, 23, 49), 1);
  assert.equal(ink(img, 16, 30), 0);
  const h = makeImage(60, 40);
  drawErrorBar(h, { x: 30, y: 20.5 }, 10, 50, { horizontal: true, rgb: [255, 0, 0] });
  assert.deepEqual([...h.data.slice((20 * 60 + 30) * 4, (20 * 60 + 30) * 4 + 3)], [255, 0, 0]);
});
