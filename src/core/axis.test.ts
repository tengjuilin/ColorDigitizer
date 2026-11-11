// Tests of the 1-D axis calibration: segments at breaks, problems, least-squares values and their inverse,
// the misfit check and filling evenly stepped tick values.

import assert from 'node:assert/strict';
import { test } from 'vitest';
import { type AxisCal, axisMisfit, axisPosFn, axisProblem, axisSegments, axisValueFn, fillTickValues } from './axis.ts';

const near = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('axisSegments splits at breaks; a tick in a gap belongs to none', () => {
  const cal: AxisCal = {
    scale: 'linear',
    ticks: [
      { pos: 0.1, value: 0 },
      { pos: 0.3, value: 10 },
      { pos: 0.45, value: 99 },
      { pos: 0.6, value: 100 },
      { pos: 0.9, value: 200 },
    ],
    breaks: [{ t0: 0.5, t1: 0.4 }],
  };
  const s = axisSegments(cal);
  assert.equal(s.length, 2);
  assert.equal(s[0].t0, Number.NEGATIVE_INFINITY);
  assert.equal(s[0].t1, 0.4);
  assert.equal(s[1].t0, 0.5);
  assert.equal(s[1].t1, Number.POSITIVE_INFINITY);
  assert.deepEqual(
    s.map((g) => g.ticks.map((k) => k.value)),
    [
      [0, 10],
      [100, 200],
    ],
  );
  assert.equal(axisSegments({ scale: 'linear', ticks: [] }).length, 1);
});

test('axisProblem names missing, non-positive log and one-sided break ticks', () => {
  assert.equal(
    axisProblem({ scale: 'linear', ticks: [{ pos: 0, value: 1 }] }),
    'Add at least two ticks with numeric values.',
  );
  assert.equal(
    axisProblem({
      scale: 'linear',
      ticks: [
        { pos: 0, value: 1 },
        { pos: 1, value: Number.NaN },
      ],
    }),
    'Add at least two ticks with numeric values.',
  );
  assert.equal(
    axisProblem({
      scale: 'log10',
      ticks: [
        { pos: 0, value: 0 },
        { pos: 1, value: 10 },
      ],
    }),
    'Log scale needs positive tick values.',
  );
  assert.equal(
    axisProblem({
      scale: 'linear',
      ticks: [
        { pos: 0.1, value: 0 },
        { pos: 0.2, value: 1 },
        { pos: 0.8, value: 50 },
      ],
      breaks: [{ t0: 0.4, t1: 0.5 }],
    }),
    'Add two ticks on each side of the axis break.',
  );
  assert.equal(
    axisProblem({
      scale: 'linear',
      ticks: [
        { pos: 0.5, value: 0 },
        { pos: 0.5, value: 1 },
      ],
    }),
    'Ticks must be at different positions along the axis.',
  );
  assert.equal(
    axisProblem({
      scale: 'linear',
      ticks: [
        { pos: 0.1, value: 5 },
        { pos: 0.9, value: 5 },
      ],
    }),
    'Ticks must have different values.',
  );
  assert.equal(
    axisProblem({
      scale: 'linear',
      ticks: [
        { pos: 0, value: 0 },
        { pos: 1, value: 1 },
      ],
    }),
    null,
  );
});

test('axisValueFn: two ticks give the exact line, extrapolated both ways', () => {
  const f = axisValueFn({
    scale: 'linear',
    ticks: [
      { pos: 0.2, value: 10 },
      { pos: 0.6, value: 30 },
    ],
  })!;
  near(f(0.2), 10);
  near(f(0.4), 20);
  near(f(0), 0);
  near(f(1), 50);
  assert.equal(axisValueFn({ scale: 'linear', ticks: [] }), null);
});

test('axisValueFn: least squares spreads one off tick instead of bending at it', () => {
  // Ticks at 0, 25, 50, 75, 100 on pos 0..1, the middle one placed 0.02 too far.
  const cal: AxisCal = {
    scale: 'linear',
    ticks: [0, 0.25, 0.52, 0.75, 1].map((pos, i) => ({ pos, value: 25 * i })),
  };
  const f = axisValueFn(cal)!;
  // Tick to tick would read 50 at 0.52; the fitted line reads close to the true 52.
  assert.ok(Math.abs(f(0.52) - 52) < 0.5, String(f(0.52)));
  near(f(0), 0, 0.5);
  near(f(1), 100, 0.5);
  const m = axisMisfit(cal)!;
  assert.equal(m.index, 2);
  assert.ok(m.miss > 0.01 && m.miss < 0.03, String(m.miss));
});

test('axisValueFn and axisPosFn on a log axis', () => {
  const cal: AxisCal = {
    scale: 'log10',
    ticks: [
      { pos: 0, value: 1 },
      { pos: 0.5, value: 100 },
      { pos: 1, value: 10000 },
    ],
  };
  const f = axisValueFn(cal)!;
  const g = axisPosFn(cal)!;
  near(f(0.25), 10, 1e-9);
  near(f(0.75), 1000, 1e-6);
  near(f(1.25), 1e5, 1e-4);
  near(g(10), 0.25);
  near(g(1e5), 1.25);
  assert.ok(Number.isNaN(g(0)));
  assert.ok(Number.isNaN(g(-5)));
  assert.equal(axisMisfit(cal)!.miss < 1e-12, true);
});

test('broken axis: values per segment, NaN in the gap, inverse round trip', () => {
  // 0..10 on pos 0..0.4, a gap to 0.5, then 100..200 on 0.5..1.
  const cal: AxisCal = {
    scale: 'linear',
    ticks: [
      { pos: 0, value: 0 },
      { pos: 0.2, value: 5 },
      { pos: 0.4, value: 10 },
      { pos: 0.5, value: 100 },
      { pos: 1, value: 200 },
    ],
    breaks: [{ t0: 0.4, t1: 0.5 }],
  };
  assert.equal(axisProblem(cal), null);
  const f = axisValueFn(cal)!;
  const g = axisPosFn(cal)!;
  near(f(0.1), 2.5);
  near(f(0.75), 150);
  assert.ok(Number.isNaN(f(0.45)));
  // Values the break cut out have no position.
  assert.ok(Number.isNaN(g(50)));
  for (const pos of [-0.2, 0, 0.13, 0.4, 0.5, 0.77, 1, 1.3]) near(g(f(pos)), pos, 1e-9);
  // A misfit needs 3 ticks in some segment: the first one has them, on its line.
  near(axisMisfit(cal)!.miss, 0);
});

test('axisPosFn inverts axisValueFn on a decreasing linear axis', () => {
  // A y axis: values grow upward, so they fall as v grows.
  const cal: AxisCal = {
    scale: 'linear',
    ticks: [
      { pos: 0.1, value: 40 },
      { pos: 0.5, value: 20 },
      { pos: 0.9, value: 0 },
    ],
  };
  const f = axisValueFn(cal)!;
  const g = axisPosFn(cal)!;
  for (const v of [-10, 0, 7.5, 33, 60]) near(f(g(v)), v, 1e-9);
});

test('axisMisfit is null with fewer than 3 ticks in every segment', () => {
  assert.equal(
    axisMisfit({
      scale: 'linear',
      ticks: [
        { pos: 0, value: 0 },
        { pos: 1, value: 1 },
      ],
    }),
    null,
  );
});

test('axisMisfit finds a misread label on a log axis (in log space)', () => {
  const cal: AxisCal = {
    scale: 'log10',
    ticks: [
      { pos: 0, value: 1 },
      { pos: 0.25, value: 10 },
      { pos: 0.5, value: 1000 },
      { pos: 0.75, value: 1000 },
      { pos: 1, value: 10000 },
    ],
  };
  const m = axisMisfit(cal)!;
  assert.equal(m.index, 2);
  assert.ok(m.miss > 0.1);
});

test('fillTickValues: linear steps from two typed values, a missed mark leaves a hole', () => {
  // Marks every 40 px from 100, the one at 260 not found.
  const pos = [100, 140, 180, 220, 300];
  const out = fillTickValues(
    pos,
    [
      { i: 0, value: 0 },
      { i: 1, value: 0.1 },
    ],
    'linear',
  );
  assert.deepEqual(out, [0, 0.1, 0.2, 0.3, 0.5]);
  // Marks given in any order (a y axis read top to bottom).
  assert.deepEqual(
    fillTickValues(
      [300, 250, 200, 150],
      [
        { i: 0, value: 0 },
        { i: 3, value: 30 },
      ],
      'linear',
    ),
    [0, 10, 20, 30],
  );
});

test('fillTickValues: geometric steps on a log axis', () => {
  const out = fillTickValues(
    [10, 60, 110, 160, 210],
    [
      { i: 1, value: 10 },
      { i: 2, value: 100 },
    ],
    'log10',
  );
  assert.deepEqual(out, [1, 10, 100, 1000, 10000]);
});

test('fillTickValues refuses uneven typed values, uneven marks and too few values', () => {
  const pos = [0, 10, 20, 30];
  assert.equal(
    fillTickValues(
      pos,
      [
        { i: 0, value: 0 },
        { i: 1, value: 10 },
        { i: 3, value: 25 },
      ],
      'linear',
    ),
    null,
  );
  assert.equal(fillTickValues(pos, [{ i: 0, value: 0 }], 'linear'), null);
  assert.equal(
    fillTickValues(
      [0, 10, 25, 30],
      [
        { i: 0, value: 0 },
        { i: 1, value: 10 },
      ],
      'linear',
    ),
    null,
  );
  assert.equal(
    fillTickValues(
      pos,
      [
        { i: 0, value: 0 },
        { i: 1, value: 10 },
      ],
      'log10',
    ),
    null,
  );
  // Three consistent values pass.
  assert.deepEqual(
    fillTickValues(
      pos,
      [
        { i: 0, value: 0 },
        { i: 1, value: 10 },
        { i: 3, value: 30 },
      ],
      'linear',
    ),
    [0, 10, 20, 30],
  );
});
