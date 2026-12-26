// Tests of finding axis tick marks on painted (anti-aliased) figures: inward and outward, major and minor, and
// snapping a clicked calibration point onto one.

import assert from 'node:assert/strict';
import { drawAxis, strokePolyline, strokeRect } from '@tests/helpers/chart-paint.ts';
import { makeImage } from '@tests/helpers/images.ts';
import { test } from 'vitest';
import { axisValueFn, fillTickValues } from '@/core/imaging/axis.ts';
import { findAxisTickMarks, snapAxisTick, snapToAxisTick } from '@/core/imaging/chart/axis-lines.ts';
import type { PixelImage } from '@/shared/types/index.ts';

const near = (a: number | undefined, b: number, tol = 0.2) =>
  assert.ok(a !== undefined && Math.abs(a - b) <= tol, `${a} vs ${b}`);
const range = (a: number, b: number, step: number) =>
  Array.from({ length: Math.floor((b - a) / step) + 1 }, (_, i) => a + i * step);
// drawAxis takes continuous coordinates (pixel i covers [i, i + 1)); +0.5 puts a 1 px line on pixel i.
const px = (i: number) => i + 0.5;

// A Prism-style plot: a left axis at column 60 (y 20..250) and a bottom axis at row 250 (x 60..380), outward
// ticks, no top or right axis.
function prism(): PixelImage {
  const img = makeImage(420, 300);
  drawAxis(img, { side: 'left', at: px(60), from: 20, to: 250, ticks: range(30, 230, 40).map(px), tickLen: 6 });
  drawAxis(img, { side: 'bottom', at: px(250), from: 60, to: 380, ticks: range(100, 350, 50).map(px), tickLen: 6 });
  return img;
}

test('findAxisTickMarks: outward ticks on the bottom axis, positions to a fraction of a pixel', () => {
  const img = makeImage(420, 300);
  const ticks = [100.25, 150.5, 200.75, 251, 300.5];
  drawAxis(img, { side: 'bottom', at: px(250), from: 60, to: 380, ticks, tickLen: 7 });
  drawAxis(img, { side: 'left', at: px(60), from: 20, to: 250, ticks: [], tickLen: 6 });
  const { marks, outward } = findAxisTickMarks(img, { side: 'bottom', at: 250, from: 60, to: 380 });
  assert.equal(outward, true);
  assert.equal(marks.length, ticks.length);
  // A centered 1 px mark at continuous x covers pixel indices around x − 0.5.
  marks.forEach((m, i) => near(m.pos, ticks[i] - 0.5, 0.15));
  assert.ok(marks.every((m) => m.major));
});

test('findAxisTickMarks: inward ticks on a left axis inside a full frame', () => {
  const img = makeImage(400, 300);
  strokeRect(img, { x0: px(50), y0: px(30), x1: px(350), y1: px(260) }, 1, [0, 0, 0]);
  const ys = range(60, 240, 45);
  drawAxis(img, { side: 'left', at: px(50), from: 30, to: 260, ticks: ys.map(px), tickLen: 5, inward: true });
  const { marks, outward } = findAxisTickMarks(img, { side: 'left', at: 50, from: 30, to: 260 });
  assert.equal(outward, false);
  assert.deepEqual(
    marks.map((m) => Math.round(m.pos)),
    ys,
  );
});

test('findAxisTickMarks: ticks crossing the line count as outward', () => {
  const img = makeImage(400, 300);
  const xs = range(80, 320, 60);
  drawAxis(img, { side: 'bottom', at: px(200), from: 50, to: 350, ticks: xs.map(px), tickLen: 5 });
  drawAxis(img, { side: 'bottom', at: px(200), from: 50, to: 350, ticks: xs.map(px), tickLen: 5, inward: true });
  const { marks, outward } = findAxisTickMarks(img, { side: 'bottom', at: 200, from: 50, to: 350 });
  assert.equal(outward, true);
  assert.equal(marks.length, xs.length);
});

test('findAxisTickMarks: major and minor ticks; text strokes touching the line are dropped', () => {
  const img = makeImage(420, 300);
  const major = range(80, 330, 50);
  const minor = range(105, 305, 50);
  drawAxis(img, {
    side: 'bottom',
    at: px(250),
    from: 60,
    to: 380,
    ticks: major.map(px),
    minor: minor.map(px),
    tickLen: 8,
  });
  // Three strokes 2 px apart (a letter touching the axis), as long as the major ticks.
  for (const x of [352, 354, 356])
    strokePolyline(
      img,
      [
        { x: px(x), y: 251 },
        { x: px(x), y: 259 },
      ],
      1,
      [0, 0, 0],
    );
  const { marks } = findAxisTickMarks(img, { side: 'bottom', at: 250, from: 60, to: 380 });
  assert.deepEqual(
    marks.filter((m) => m.major).map((m) => Math.round(m.pos)),
    major,
  );
  assert.deepEqual(
    marks.filter((m) => !m.major).map((m) => Math.round(m.pos)),
    minor,
  );
  // Snapping prefers a major mark within the tolerance, else the nearest mark.
  assert.equal(Math.round(snapAxisTick(marks, 95, 16)), 80);
  assert.equal(Math.round(snapAxisTick(marks, 104, 6)), 105);
  assert.equal(snapAxisTick(marks, 116, 3), 116);
});

test('findAxisTickMarks on a log axis: decades major, 2..9 minor; values from two typed labels', () => {
  const img = makeImage(420, 300);
  const x0 = 60;
  const decade = 100;
  const majors = [0, 1, 2, 3].map((d) => x0 + d * decade);
  const minors = [0, 1, 2].flatMap((d) => range(2, 9, 1).map((k) => x0 + d * decade + decade * Math.log10(k)));
  drawAxis(img, {
    side: 'bottom',
    at: px(250),
    from: 50,
    to: 370,
    ticks: majors.map(px),
    minor: minors.map(px),
    tickLen: 8,
  });
  const { marks } = findAxisTickMarks(img, { side: 'bottom', at: 250, from: 50, to: 370 });
  const maj = marks.filter((m) => m.major);
  assert.deepEqual(
    maj.map((m) => Math.round(m.pos)),
    majors,
  );
  assert.equal(marks.filter((m) => !m.major).length, minors.length);
  const values = fillTickValues(
    maj.map((m) => m.pos),
    [
      { i: 0, value: 1 },
      { i: 1, value: 10 },
    ],
    'log10',
  )!;
  assert.deepEqual(values, [1, 10, 100, 1000]);
  const f = axisValueFn({ scale: 'log10', ticks: maj.map((m, i) => ({ pos: m.pos, value: values[i] })) })!;
  // The minor mark for 5 in the second decade.
  const five = marks.find((m) => !m.major && Math.abs(m.pos - (x0 + decade + decade * Math.log10(5))) < 1)!;
  near(f(five.pos), 50, 0.6);
});

test('snapToAxisTick: a click near a tick lands where the mark meets its axis line; none far from the axes', () => {
  const img = prism();
  const left = snapToAxisTick(img, { x: 57, y: 73 }, 8, 6);
  near(left?.x, 60.5);
  near(left?.y, 70.5);
  const bottom = snapToAxisTick(img, { x: 152.3, y: 255 }, 8, 6);
  near(bottom?.x, 150.5);
  near(bottom?.y, 250.5);
  assert.equal(snapToAxisTick(img, { x: 200, y: 100 }, 8, 6), null);
  assert.equal(snapToAxisTick(img, { x: 57, y: 90 }, 8, 6), null, 'no mark within the tolerance');
});

test('snapToAxisTick: a click at the origin lands on the middle of a thick axis line', () => {
  for (const width of [1, 3, 5]) {
    const img = makeImage(420, 300);
    drawAxis(img, {
      side: 'left',
      at: px(60),
      from: 20,
      to: 250,
      ticks: [50, 100, 150, 200].map(px),
      tickLen: 8,
      width,
    });
    drawAxis(img, {
      side: 'bottom',
      at: px(250),
      from: 60,
      to: 380,
      ticks: [60, 160, 260, 360].map(px),
      tickLen: 8,
      width,
    });
    const at = snapToAxisTick(img, { x: 61, y: 251 }, 8, 6);
    near(at?.x, 60.5, 0.3);
    near(at?.y, 250.5, 0.3);
  }
});
