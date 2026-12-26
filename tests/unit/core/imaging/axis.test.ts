// Tests of the 1-D axis calibration: segments at breaks, problems, least-squares values and their inverse,
// the misfit check and filling evenly stepped tick values.

import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  type AxisCal,
  axisMisfit,
  axisPosFn,
  axisProblem,
  axisSegments,
  axisValueFn,
  fillTickValues,
} from '@/core/imaging/axis.ts';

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

test('an axis of very small values works; equal values are still refused', () => {
  const cal = (values: number[]): AxisCal => ({
    scale: 'linear',
    ticks: values.map((value, i) => ({ pos: 0.1 + 0.4 * i, value })),
  });
  for (const unit of [1e-15, 1e-18, 1e-25, 1e-200]) {
    assert.equal(axisProblem(cal([0, unit])), null, String(unit));
    near(axisValueFn(cal([0, unit, 2 * unit]))!(0.3) / unit, 0.5);
    near(axisPosFn(cal([0, unit, 2 * unit]))!(0.5 * unit), 0.3);
  }
  // Equal, or equal but for rounding (0.1 + 0.2), at any size; and values that rise and fall back alike.
  const third = 0.1 + 0.2;
  for (const v of [
    [0, 0],
    [1e-20, 1e-20],
    [0.3, third],
    [3e9, third * 1e10],
    [0, 1, 0],
    [0.1, 0.7, 0.1],
  ])
    assert.equal(axisProblem(cal(v)), 'Ticks must have different values.', String(v));
  // A small difference of large values is a real one.
  assert.equal(axisProblem(cal([1e6, 1e6 + 0.001])), null);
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

test('axisMisfit names the tick without which the others are even, on a short axis too', () => {
  const at = (values: number[]) =>
    axisMisfit({ scale: 'linear', ticks: values.map((value, i) => ({ pos: 100 - 20 * i, value })) })!;
  // 160 for 80 tilts the line, so 120 is further off it than 160.
  const m = at([0, 40, 160, 120]);
  assert.deepEqual([m.index, m.rivals], [2, []]);
  near(m.miss, 0.5);
  // Each tick misread in turn, high and low, among 4 to 7 ticks placed up to half a pixel off.
  const wobble = [0.4, -0.5, 0.2, 0.5, -0.3, -0.4, 0.1];
  for (let n = 4; n <= 7; n++)
    for (let bad = 0; bad < n; bad++)
      for (const by of [-95, 20, 75, 400]) {
        const ticks = Array.from({ length: n }, (_, i) => ({ pos: 60 * i + wobble[i], value: 40 * i }));
        ticks[bad].value += by;
        const { index, rivals } = axisMisfit({ scale: 'linear', ticks })!;
        assert.deepEqual([index, rivals], [bad, []], `${n} ticks, tick ${bad} off by ${by}`);
      }
});

test('axisMisfit gives the rivals when the wrong tick cannot be told', () => {
  const at = (values: number[], pos = [0, 1, 2, 3]) =>
    axisMisfit({ scale: 'linear', ticks: values.map((value, i) => ({ pos: pos[i], value })) })!;
  // Any two of three ticks lie on a line.
  const three = at([0, 10, 200]);
  assert.deepEqual([three.index, ...three.rivals].sort(), [0, 1, 2]);
  assert.ok(three.miss > 0.5);
  // 0, 10, 10, 20: the second or the third.
  const twin = at([0, 10, 10, 20]);
  assert.deepEqual([twin.index, ...twin.rivals].sort(), [1, 2]);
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

test('fillTickValues: zero is 0, not dust, and very small steps keep their values', () => {
  const fill = (n: number, known: { i: number; value: number }[]) =>
    fillTickValues(
      Array.from({ length: n }, (_, i) => 40 * i),
      known,
      'linear',
    );
  // The zero mark came out as -5.55e-17.
  const typed = [
    { i: 0, value: -0.3 },
    { i: 1, value: -0.2 },
  ];
  assert.deepEqual(fill(5, typed), [-0.3, -0.2, -0.1, 0, 0.1]);
  for (const unit of [1e-12, 1e-20])
    assert.deepEqual(
      fill(4, [
        { i: 0, value: -unit },
        { i: 2, value: unit },
      ])!.map((v) => v / unit),
      [-1, 0, 1, 2],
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
