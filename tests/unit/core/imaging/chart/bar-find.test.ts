// Tests of finding bars from pixels (bar-find.ts) and the axes' L (findAxisFrame) on painted charts.

import assert from 'node:assert/strict';
import { makeImage, setPixel } from '@tests/helpers/images.ts';
import { test } from 'vitest';
import { findAxisFrame, findAxisFrames } from '@/core/imaging/chart/axis-find.ts';
import { barColors, findBars, segmentBoxes } from '@/core/imaging/chart/bar-find.ts';
import { findSwatches } from '@/core/imaging/chart/legend-find.ts';
import type { PixelImage, Rgb } from '@/shared/types/index.ts';

const rect = (img: PixelImage, x0: number, y0: number, x1: number, y1: number, c: Rgb) => {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) setPixel(img, x, y, c);
};
const BLACK: Rgb = [0, 0, 0];
const RED: Rgb = [220, 60, 50];
const BLUE: Rgb = [60, 100, 200];

// Axes: left line x 50–52, bottom line y 300–302, plot area x 52–450, y 40–300.
function axes(img: PixelImage) {
  rect(img, 50, 40, 52, 302, BLACK);
  rect(img, 50, 300, 450, 302, BLACK);
  // Tick marks on the left and the bottom (they must not break the lines).
  for (let y = 60; y < 300; y += 60) rect(img, 44, y, 50, y + 2, BLACK);
  for (let x = 100; x < 450; x += 80) rect(img, x, 302, x + 2, 308, BLACK);
}

test('findBars: grouped bars, their colors and ends', () => {
  const img = makeImage(500, 340);
  axes(img);
  rect(img, 80, 120, 120, 300, RED);
  rect(img, 120, 200, 160, 300, BLUE);
  rect(img, 240, 90, 280, 300, RED);
  rect(img, 280, 150, 320, 300, BLUE);
  // An error bar and a dot on the first bar's top, a dashed line across all.
  rect(img, 99, 100, 101, 120, BLACK);
  for (let x = 60; x < 440; x += 12) rect(img, x, 250, x + 6, 253, BLACK);
  const bars = findBars(img, { x0: 52, y0: 40, x1: 450, y1: 300 }, 'y', 300, [-1]);
  assert.equal(bars.length, 4);
  assert.deepEqual(barColors(bars), [RED, BLUE]);
  const red = segmentBoxes(bars, RED, 'y');
  assert.deepEqual(
    red.map((b) => [b.x0, b.x1, b.y0, b.y1]),
    [
      [80, 120, 120, 300],
      [240, 280, 90, 300],
    ],
  );
});

test('findBars: a stacked bar gives one segment per color', () => {
  const img = makeImage(500, 340);
  axes(img);
  rect(img, 100, 200, 160, 300, BLUE);
  rect(img, 100, 130, 160, 200, RED);
  const [bar] = findBars(img, { x0: 52, y0: 40, x1: 450, y1: 300 }, 'y', 300, [-1]);
  assert.deepEqual(
    bar.segments.map((s) => [s.from, s.to, s.rgb]),
    [
      [300, 200, BLUE],
      [200, 130, RED],
    ],
  );
});

test('findBars: a hollow bar ends at its top stroke, not at dots or its error bar', () => {
  const img = makeImage(500, 340);
  axes(img);
  // Outline 3 px wide, x 100–160, top stroke y 150–153.
  rect(img, 100, 150, 103, 300, BLUE);
  rect(img, 157, 150, 160, 300, BLUE);
  rect(img, 100, 150, 160, 153, BLUE);
  rect(img, 129, 120, 131, 150, BLUE);
  rect(img, 110, 160, 122, 172, BLACK);
  const bars = findBars(img, { x0: 52, y0: 40, x1: 450, y1: 300 }, 'y', 300, [-1]);
  assert.equal(bars.length, 1);
  assert.equal(bars[0].hollow, true);
  assert.equal(bars[0].segments[0].to, 151.5);
});

test('findBars: horizontal bars and bars below zero', () => {
  const img = makeImage(500, 340);
  rect(img, 52, 60, 300, 90, RED);
  rect(img, 52, 120, 200, 150, RED);
  const h = findBars(img, { x0: 52, y0: 40, x1: 450, y1: 300 }, 'x', 52, [1]);
  assert.deepEqual(
    h.map((b) => [b.across0, b.across1, b.segments[0].to]),
    [
      [60, 90, 300],
      [120, 150, 200],
    ],
  );
  const img2 = makeImage(500, 340);
  rect(img2, 80, 100, 120, 200, BLUE);
  rect(img2, 160, 200, 200, 260, BLUE);
  const v = findBars(img2, { x0: 52, y0: 40, x1: 450, y1: 300 }, 'y', 200, [-1, 1]);
  assert.deepEqual(
    v.map((b) => [b.sign, b.segments[0].to]),
    [
      [-1, 100],
      [1, 260],
    ],
  );
});

test('findAxisFrame: the L of the axes over a loose chart box, through tick marks', () => {
  const img = makeImage(500, 340);
  axes(img);
  rect(img, 80, 120, 120, 300, RED);
  // A bar's outline is a long line too, but it does not meet the bottom axis' left end.
  rect(img, 240, 90, 242, 300, BLACK);
  assert.deepEqual(findAxisFrame(img, { x0: 0, y0: 0, x1: 500, y1: 340 }), { x0: 51, y0: 40, x1: 450, y1: 301 });
  assert.equal(findAxisFrame(makeImage(200, 200), { x0: 0, y0: 0, x1: 200, y1: 200 }), null);
});

test('findBars: a one-pixel speck does not split a bar in two', () => {
  const img = makeImage(500, 340);
  axes(img);
  rect(img, 100, 150, 160, 300, BLUE);
  rect(img, 130, 100, 131, 300, [200, 200, 205]);
  const bars = findBars(img, { x0: 52, y0: 40, x1: 450, y1: 300 }, 'y', 300, [-1]);
  assert.deepEqual(
    bars.map((b) => [b.across0, b.across1]),
    [[100, 160]],
  );
});

test('findAxisFrames: panels side by side on one row, and an x axis crossing the y axis', () => {
  const img = makeImage(900, 340);
  axes(img);
  // A second panel: its x axis runs on 20 px left of its y axis.
  rect(img, 530, 40, 532, 302, BLACK);
  rect(img, 510, 300, 860, 302, BLACK);
  const frames = findAxisFrames(img, { x0: 0, y0: 0, x1: 900, y1: 340 }, { w: 150, h: 150 });
  assert.deepEqual(
    frames.map((f) => f.x0).sort((u, v) => u - v),
    [51, 531],
  );
});

test('findSwatches: the legend patches of the bar colors, in reading order, not the bars', () => {
  const img = makeImage(500, 340);
  axes(img);
  rect(img, 80, 120, 120, 300, RED);
  rect(img, 120, 200, 160, 300, BLUE);
  // Legend below the axes: blue first, then red; a short red bar is not a swatch.
  rect(img, 200, 320, 210, 330, BLUE);
  rect(img, 260, 320, 270, 330, RED);
  rect(img, 300, 292, 310, 300, RED);
  const sw = findSwatches(
    img,
    { x0: 0, y0: 0, x1: 500, y1: 340 },
    [RED, BLUE],
    [
      { x0: 80, y0: 120, x1: 120, y1: 300 },
      { x0: 120, y0: 200, x1: 160, y1: 300 },
      { x0: 300, y0: 292, x1: 310, y1: 300 },
    ],
    30,
  );
  assert.deepEqual(
    sw.map((s) => [s.rgb, s.box.x0, s.box.y0]),
    [
      [BLUE, 200, 320],
      [RED, 260, 320],
    ],
  );
});

test('findBars: an outline blended into the fill at a bar top is not a segment', () => {
  const img = makeImage(500, 340);
  axes(img);
  const LIGHT: Rgb = [166, 206, 227];
  rect(img, 100, 150, 160, 300, LIGHT);
  // 0.75 light blue + 0.25 gray 30 over the top 6 px.
  rect(img, 100, 150, 160, 156, [132, 162, 178]);
  const [bar] = findBars(img, { x0: 52, y0: 40, x1: 450, y1: 300 }, 'y', 300, [-1]);
  assert.equal(bar.segments.length, 1);
  assert.equal(bar.segments[0].to, 150);
});

test('findAxisFrames: an x axis hidden under bars between its visible pieces is one line', () => {
  const img = makeImage(500, 340);
  rect(img, 50, 40, 52, 302, BLACK);
  rect(img, 50, 300, 450, 302, BLACK);
  // Bars over the axis with outlines running below it (no page under the axis there).
  for (const x of [80, 180, 280]) {
    rect(img, x, 120, x + 80, 306, [90, 110, 120]);
    rect(img, x + 2, 122, x + 78, 298, [160, 200, 220]);
  }
  assert.deepEqual(findAxisFrames(img, { x0: 0, y0: 0, x1: 500, y1: 340 }, { w: 300, h: 150 })[0], {
    x0: 51,
    y0: 40,
    x1: 450,
    y1: 301,
  });
});

test('findAxisFrames: axes that stop short of each other (R) still make the frame, not a bar edge', () => {
  const img = makeImage(500, 340);
  rect(img, 50, 40, 52, 300, BLACK);
  rect(img, 70, 300, 450, 302, BLACK);
  rect(img, 90, 120, 130, 300, BLUE);
  rect(img, 90, 120, 92, 300, BLACK);
  assert.deepEqual(findAxisFrames(img, { x0: 0, y0: 0, x1: 500, y1: 340 }, { w: 200, h: 150 })[0], {
    x0: 51,
    y0: 40,
    x1: 450,
    y1: 301,
  });
});

test('findBars: the double outline between two touching bars is not a bar', () => {
  const img = makeImage(500, 340);
  axes(img);
  rect(img, 100, 150, 140, 300, BLUE);
  rect(img, 148, 180, 188, 300, BLUE);
  rect(img, 140, 150, 148, 300, [80, 85, 95]);
  const bars = findBars(img, { x0: 52, y0: 40, x1: 450, y1: 300 }, 'y', 300, [-1]);
  assert.equal(bars.length, 2);
});
