// Tests of axis geometry on the four sides of a plot area.

import assert from 'node:assert/strict';
import { test } from 'vitest';
import { axisKeyOfSide, onSideEdge, sideEdgePoint, sidePos } from '@/core/imaging/axis-frame.ts';
import type { AxisSide, Corners } from '@/shared/types/index.ts';

const rect: Corners = [
  { x: 100, y: 50 },
  { x: 300, y: 50 },
  { x: 300, y: 250 },
  { x: 100, y: 250 },
];
// A slightly rotated and sheared quad (a scanned figure).
const skewed: Corners = [
  { x: 102, y: 48 },
  { x: 305, y: 55 },
  { x: 298, y: 252 },
  { x: 97, y: 246 },
];
const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('axisKeyOfSide', () => {
  assert.equal(axisKeyOfSide('bottom'), 'x');
  assert.equal(axisKeyOfSide('top'), 'x');
  assert.equal(axisKeyOfSide('left'), 'y');
  assert.equal(axisKeyOfSide('right'), 'y');
});

test('sideEdgePoint lies on each side of a rectangle', () => {
  assert.deepEqual(sideEdgePoint(rect, 'bottom', 0.25), { x: 150, y: 250 });
  assert.deepEqual(sideEdgePoint(rect, 'top', 0.25), { x: 150, y: 50 });
  assert.deepEqual(sideEdgePoint(rect, 'left', 0.25), { x: 100, y: 100 });
  assert.deepEqual(sideEdgePoint(rect, 'right', 0.25), { x: 300, y: 100 });
  // Clamped to -0.5..1.5 of the side.
  assert.deepEqual(sideEdgePoint(rect, 'bottom', 9), { x: 400, y: 250 });
  assert.deepEqual(sideEdgePoint(rect, 'left', -9), { x: 100, y: -50 });
});

test('sidePos reads u on bottom/top and v on left/right, outside too', () => {
  const p = { x: 150, y: 200 };
  near(sidePos(rect, 'bottom', p), 0.25);
  near(sidePos(rect, 'top', p), 0.25);
  near(sidePos(rect, 'left', p), 0.75);
  near(sidePos(rect, 'right', p), 0.75);
  near(sidePos(rect, 'bottom', { x: 80, y: 270 }), -0.1);
});

test('sidePos and sideEdgePoint round trip on a skewed quad, for every side', () => {
  for (const side of ['bottom', 'top', 'left', 'right'] as AxisSide[])
    for (const t of [-0.3, 0, 0.4, 1, 1.2]) near(sidePos(skewed, side, sideEdgePoint(skewed, side, t)), t);
});

test('onSideEdge keeps the position along the axis and moves the point onto the edge', () => {
  assert.deepEqual(onSideEdge(rect, 'bottom', { x: 170, y: 262 }), { x: 170, y: 250 });
  assert.deepEqual(onSideEdge(rect, 'right', { x: 290, y: 130 }), { x: 300, y: 130 });
  const q = onSideEdge(skewed, 'top', { x: 200, y: 70 });
  near(sidePos(skewed, 'top', q), sidePos(skewed, 'top', { x: 200, y: 70 }));
  near(sidePos(skewed, 'left', q), 0);
  assert.deepEqual(onSideEdge(null, 'left', { x: 1, y: 2 }), { x: 1, y: 2 });
});
