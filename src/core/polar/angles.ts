// Polar angle calibration (pure): which angle value a page direction around the center carries. Page angles are
// radians from +x toward +y, and y points down, so a growing page angle turns clockwise on screen. Two angle ticks
// give the zero and the direction (user decision, FEATURE.md); without them the panel's fallback zero and direction
// hold (12 o'clock, clockwise by default).

import type { Point } from '../../types/index.ts';

export const TAU = 2 * Math.PI;

/** The angle in [0, 2π). */
export function normAngle(a: number): number {
  const r = a % TAU;
  if (r >= 0) return r;
  // A hair below 0 plus 2π rounds to 2π itself, which is outside the range.
  const s = r + TAU;
  return s >= TAU ? 0 : s;
}

/** The page angle turned from a0 to a1 in the direction angles grow (clockwise on screen), in [0, 2π). */
export function sweep(a0: number, a1: number): number {
  return normAngle(a1 - a0);
}

/** The signed difference a − b folded into (−π, π]. */
export function angleDiff(a: number, b: number): number {
  const d = normAngle(a - b);
  return d > Math.PI ? d - TAU : d;
}

export interface AngleCal {
  /** The angle value (in the panel's unit) of a page angle, in [lo, lo + full turn): lo is the start of the lowest tick's turn (0, usually), or that tick itself when it is negative. */
  valueAt(pageAngle: number): number;
  /** The page angle (radians, [0, 2π)) of an angle value. */
  pageAngleOf(value: number): number;
  /** Page angle of value 0. */
  zero: number;
  /** Values grow clockwise on screen. */
  clockwise: boolean;
  /** Largest angle between a tick and where the calibration puts its value, radians (0 for the fallback). */
  misfit: number;
}

export interface AngleTickLike {
  x: number;
  y: number;
  value: number;
}

// Ticks this close to the center give no direction.
const MIN_TICK_R = 3;
// Largest disagreement (radians) between ticks before the calibration is refused: 3°.
const MAX_MISFIT = (3 * Math.PI) / 180;

const fullTurn = (unit: 'deg' | 'rad') => (unit === 'deg' ? 360 : TAU);

function makeCal(zero: number, clockwise: boolean, unit: 'deg' | 'rad', lo: number, misfit: number): AngleCal {
  const full = fullTurn(unit);
  const dir = clockwise ? 1 : -1;
  return {
    zero: normAngle(zero),
    clockwise,
    misfit,
    valueAt(pageAngle) {
      const v = (normAngle(dir * (pageAngle - zero)) / TAU) * full;
      // Into [lo, lo + full): ticks at −180…180 read back as −180…180, not 0…360.
      // (A hair of slack so the lowest tick itself does not come back a full turn up.)
      const k = Math.floor((v - lo) / full + 1e-9);
      return v - k * full;
    },
    pageAngleOf(value) {
      return normAngle(zero + (dir * value * TAU) / full);
    },
  };
}

/**
 * Angle calibration from the angle ticks around `center` (values in `unit`; NaN values are ignored). With fewer than
 * two typed ticks the fallback zero (a page angle) and direction hold. Two ticks fix the direction unless they are
 * half a turn apart, where both directions fit and the fallback's direction is kept. More ticks are fitted (circular
 * mean of the zero) and refused when one sits more than 3° off.
 */
export function angleCal(
  center: Point,
  ticks: AngleTickLike[],
  fallback: { zero: number; clockwise: boolean },
  unit: 'deg' | 'rad',
): AngleCal | { problem: string } {
  const full = fullTurn(unit);
  const typed = ticks.filter((t) => Number.isFinite(t.value));
  if (typed.length < 2) return makeCal(fallback.zero, fallback.clockwise, unit, 0, 0);
  if (typed.some((t) => Math.hypot(t.x - center.x, t.y - center.y) < MIN_TICK_R))
    return { problem: 'An angle tick sits on the center.' };
  const phi = typed.map((t) => Math.atan2(t.y - center.y, t.x - center.x));
  const theta = typed.map((t) => (t.value / full) * TAU);
  if (theta.every((th) => Math.abs(angleDiff(th, theta[0])) < 1e-9))
    return { problem: 'The angle ticks carry the same angle; two different ones give the zero and the direction.' };

  // For each direction, the zero each tick implies, their circular mean and the worst tick's distance from it.
  const fitDir = (dir: number) => {
    const zs = phi.map((p, i) => p - dir * theta[i]);
    const zero = Math.atan2(
      zs.reduce((s, z) => s + Math.sin(z), 0),
      zs.reduce((s, z) => s + Math.cos(z), 0),
    );
    return { zero, misfit: Math.max(...zs.map((z) => Math.abs(angleDiff(z, zero)))) };
  };
  const cw = fitDir(1);
  const ccw = fitDir(-1);
  // Ticks half a turn apart (only) fit both directions equally: keep the fallback's.
  const tie = Math.abs(cw.misfit - ccw.misfit) < 1e-6;
  const clockwise = tie ? fallback.clockwise : cw.misfit < ccw.misfit;
  const best = clockwise ? cw : ccw;
  if (best.misfit > MAX_MISFIT)
    return {
      problem: `The angle ticks disagree by ${((best.misfit * 180) / Math.PI).toFixed(1)}°: check their values and unit.`,
    };
  // The turn starts at 0 also when the ticks do not (90° and 180° only: a point at 45° is 45°, not 405°).
  const lowest = Math.min(...typed.map((t) => t.value));
  return makeCal(
    best.zero,
    clockwise,
    unit,
    lowest < 0 ? lowest : full * Math.floor(lowest / full + 1e-9),
    best.misfit,
  );
}
