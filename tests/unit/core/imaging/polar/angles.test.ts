import assert from 'node:assert/strict';
import { test } from 'vitest';
import { type AngleCal, angleCal, angleDiff, normAngle, sweep, TAU } from '@/core/imaging/polar/angles.ts';

const C = { x: 100, y: 100 };
const DEG = Math.PI / 180;
// A tick at page angle `deg` (degrees, clockwise on screen from 3 o'clock) carrying `value`.
const tick = (deg: number, value: number, r = 80) => ({
  x: C.x + r * Math.cos(deg * DEG),
  y: C.y + r * Math.sin(deg * DEG),
  value,
});
const FALLBACK = { zero: -Math.PI / 2, clockwise: true };

function ok(cal: AngleCal | { problem: string }): AngleCal {
  assert.ok(!('problem' in cal), JSON.stringify(cal));
  return cal as AngleCal;
}
const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test('normAngle, sweep and angleDiff wrap around the full turn', () => {
  close(normAngle(-Math.PI / 2), 1.5 * Math.PI);
  close(normAngle(5 * Math.PI), Math.PI);
  close(sweep(1.5 * Math.PI, 0.5 * Math.PI), Math.PI);
  close(sweep(6, 0.2), TAU - 6 + 0.2);
  close(angleDiff(0.1, TAU - 0.1), 0.2);
  close(angleDiff(TAU - 0.1, 0.1), -0.2);
});

test('angleCal: math convention, 0° at 3 o’clock and 90° at 12 o’clock is counter-clockwise', () => {
  const cal = ok(angleCal(C, [tick(0, 0), tick(-90, 90)], FALLBACK, 'deg'));
  assert.equal(cal.clockwise, false);
  close(cal.zero, 0);
  close(cal.valueAt(180 * DEG), 180);
  close(cal.valueAt(90 * DEG), 270); // 6 o'clock
  close(cal.pageAngleOf(90), 1.5 * Math.PI);
});

test('angleCal: compass convention, 0° at 12 and 270° at 9 o’clock is clockwise (wrap-around)', () => {
  const cal = ok(angleCal(C, [tick(-90, 0), tick(180, 270)], FALLBACK, 'deg'));
  assert.equal(cal.clockwise, true);
  close(cal.zero, 1.5 * Math.PI);
  close(cal.valueAt(0), 90);
  close(cal.valueAt(-80 * DEG), 10);
  close(cal.pageAngleOf(180), Math.PI / 2);
  // The same two directions read with 0° and 90°: counter-clockwise this time.
  const ccw = ok(angleCal(C, [tick(-90, 0), tick(180, 90)], FALLBACK, 'deg'));
  assert.equal(ccw.clockwise, false);
  close(ccw.valueAt(90 * DEG), 180);
});

test('angleCal: radians, ticks past the full turn and a rough third tick', () => {
  const cal = ok(angleCal(C, [tick(0, 0), tick(-45.5, Math.PI / 4), tick(-180, Math.PI)], FALLBACK, 'rad'));
  assert.equal(cal.clockwise, false);
  close(cal.valueAt(-90 * DEG), Math.PI / 2, 0.01);
  assert.ok(cal.misfit > 0 && cal.misfit < 1 * DEG);
  // −180…180 ticks read back in that range.
  const signed = ok(angleCal(C, [tick(0, -90), tick(90, 0), tick(180, 90), tick(-90, -180)], FALLBACK, 'deg'));
  assert.equal(signed.clockwise, true);
  close(signed.valueAt(-90 * DEG), -180);
  close(signed.valueAt(-100 * DEG), 170);
  close(signed.valueAt(-80 * DEG), -170);
  close(signed.valueAt(0), -90);
});

test('angleCal: the fallback without two typed ticks, and ticks half a turn apart keep its direction', () => {
  const none = ok(angleCal(C, [tick(30, Number.NaN), tick(0, 0)], FALLBACK, 'deg'));
  close(none.zero, 1.5 * Math.PI);
  assert.equal(none.clockwise, true);
  close(none.valueAt(0), 90);
  close(none.pageAngleOf(180), Math.PI / 2);
  const half = ok(angleCal(C, [tick(0, 0), tick(180, 180)], { zero: 1, clockwise: false }, 'deg'));
  assert.equal(half.clockwise, false);
  close(half.zero, 0);
});

test('angleCal: problems for ticks that disagree, carry one angle or sit on the center', () => {
  assert.ok('problem' in angleCal(C, [tick(0, 0), tick(90, 90), tick(180, 120)], FALLBACK, 'deg'));
  assert.ok('problem' in angleCal(C, [tick(0, 0), tick(90, 360)], FALLBACK, 'deg'));
  assert.ok('problem' in angleCal(C, [tick(0, 0, 1), tick(90, 90)], FALLBACK, 'deg'));
});

test('angleCal: the turn starts at 0 when the ticks do not', () => {
  const cal = ok(angleCal(C, [tick(-90, 90), tick(180, 180)], FALLBACK, 'deg'));
  close(cal.valueAt(-45 * DEG), 45);
  close(cal.valueAt(0), 0);
  close(cal.valueAt(90 * DEG), 270);
  // Ticks of a second turn keep it.
  close(ok(angleCal(C, [tick(-90, 450), tick(180, 540)], FALLBACK, 'deg')).valueAt(-45 * DEG), 405);
});
