// Where the axes of a plot area lie (pure): a plot area is 4 page corners [TL, TR, BR, BL] (possibly skewed),
// and an axis runs along one of its sides. Ticks sit on their side's edge, where only their position along
// the axis counts: u (left → right) for the bottom and top sides, v (top → bottom) for left and right.
// Generalizes map/field/coords.ts (bottom and left only) to axes on any side.

import type { AxisSide, Corners, Point } from '@/shared/types/index.ts';
import { bilinear, invertBilinear } from './grid.ts';

// Ticks may lie a little beyond the corners, as axes often run past the plot area (or past the image).
export const SIDE_T_MIN = -0.5;
export const SIDE_T_MAX = 1.5;

/** The value an axis on this side gives: x for the bottom and top sides, y for left and right. */
export function axisKeyOfSide(side: AxisSide): 'x' | 'y' {
  return side === 'bottom' || side === 'top' ? 'x' : 'y';
}

/** Position of a page point along the axis on `side`: u for bottom/top, v for left/right (0..1 inside). */
export function sidePos(corners: Corners, side: AxisSide, p: Point): number {
  const { u, v } = invertBilinear(corners, p);
  return axisKeyOfSide(side) === 'x' ? u : v;
}

/** Page point at position t (clamped to SIDE_T_MIN..SIDE_T_MAX) on the edge of `side`. */
export function sideEdgePoint(corners: Corners, side: AxisSide, t: number): Point {
  const s = Math.min(SIDE_T_MAX, Math.max(SIDE_T_MIN, t));
  switch (side) {
    case 'bottom':
      return bilinear(corners, s, 1);
    case 'top':
      return bilinear(corners, s, 0);
    case 'left':
      return bilinear(corners, 0, s);
    case 'right':
      return bilinear(corners, 1, s);
  }
}

/** A page point moved onto the edge of `side`, keeping its position along the axis. No plot area: unchanged. */
export function onSideEdge(corners: Corners | null | undefined, side: AxisSide, p: Point): Point {
  return corners ? sideEdgePoint(corners, side, sidePos(corners, side, p)) : p;
}
