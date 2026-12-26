// A chart axis of a plot area (pure): a ChartAxis (ticks on an edge of panel.grid.corners, scale, breaks) as a
// 1-D calibration (core/imaging/axis.ts), and page points → axis values through it (Map tool).
// x values come from a point's u across the plot area, y values from its v, whichever side the axis is on.

import { type AxisCal, axisPosFn, axisProblem, axisValueFn } from '@/core/imaging/axis.ts';
import { sidePos } from '@/core/imaging/axis-frame.ts';
import { invertBilinear } from '@/core/imaging/grid.ts';
import type { ChartAxis, Corners, Point } from '@/shared/types/index.ts';

export type AxisKey = 'x' | 'y';

/** The axis as a calibration: each tick's position across the plot area along its side. */
export function chartAxisCal(corners: Corners, axis: ChartAxis): AxisCal {
  return {
    scale: axis.scale,
    ticks: axis.ticks.map((k) => ({ pos: sidePos(corners, axis.side, k), value: k.value })),
    breaks: axis.breaks,
  };
}

export interface AxisFns {
  /** Position across the plot area (u for x, v for y) → value; null while uncalibrated or a category axis. */
  value: ((t: number) => number) | null;
  /** Value → position across the plot area. */
  pos: ((value: number) => number) | null;
  /** Why there is no value function (an axis with no ticks yet has none either, but no problem). */
  problem: string | null;
}

/** Value functions of `key`'s axis. */
export function chartAxisFns(corners: Corners | null, axis: ChartAxis, key: AxisKey): AxisFns {
  if (!corners || !axis.ticks.length) return { value: null, pos: null, problem: null };
  const cal = chartAxisCal(corners, axis);
  const problem = axisProblem(cal);
  if (problem) return { value: null, pos: null, problem: `${key.toUpperCase()} axis: ${problem}` };
  return { value: axisValueFn(cal), pos: axisPosFn(cal), problem: null };
}

/** Position of a page point across the plot area along `key`: u for x, v for y. */
export function plotPos(corners: Corners, key: AxisKey, p: Point) {
  const { u, v } = invertBilinear(corners, p);
  return key === 'x' ? u : v;
}
