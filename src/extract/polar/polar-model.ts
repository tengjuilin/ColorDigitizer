// Polar tool, model (pure): the angle and radial calibration of a polar panel, the angle defaults of each kind,
// and the slices of a single-ring pie or donut as edits of their boundaries. Slices always tile the full turn
// (or there are none), so a slice's share is its sweep alone; the editing helpers return new arrays for the
// caller to commit. Page angles are radians from +x toward +y (clockwise on screen), as in core/polar/angles.ts.

import { type AxisCal, axisMisfit, axisProblem, axisValueFn } from '../../core/axis.ts';
import { type AngleCal, angleCal, angleDiff, normAngle, sweep, TAU } from '../../core/polar/angles.ts';
import type { PixelImage, Point, PolarKind, PolarSettings, Rgb, Slice } from '../../types/index.ts';
import { formatNumber } from '../project/project-files.ts';

/**
 * Where angle 0 sits and which way angles grow, per kind, while fewer than two angle ticks are typed. Pies start
 * at 12 o'clock clockwise (the common default of plotting tools); polar plots at 3 o'clock counter-clockwise
 * (the mathematical convention, matplotlib's default).
 */
export const KIND_ANGLE_DEFAULTS: Partial<Record<PolarKind, { zero: number; clockwise: boolean }>> = {
  pie: { zero: -Math.PI / 2, clockwise: true },
  'polar-scatter': { zero: 0, clockwise: false },
};

/**
 * Sets the panel's kind; without angle ticks the kind's default zero and direction come with it. A pie always
 * takes its own (12 o'clock, clockwise): it uses no angle ticks, and its rows follow the fallback, so ticks left
 * from a polar scatter plot must not turn them.
 */
export function setPolarKind(polar: PolarSettings, kind: PolarKind): void {
  polar.kind = kind;
  const d = KIND_ANGLE_DEFAULTS[kind];
  if (d && (kind === 'pie' || polar.angleTicks.length === 0)) {
    polar.zero = d.zero;
    polar.clockwise = d.clockwise;
  }
}

// ---------------------------------------------------------------- the circle

/**
 * Whether a circle fit (refineCircle) from a center click can be taken. A click far from the middle (40–60% of the
 * radius out on the chart fixtures), or inside a nested donut's inner ring, makes the rays land on the wrong edges:
 * the fit then moves 40–135 px with an RMS residual of 7–20 px, where good fits have about 0.1 px. So the fit must
 * be clean (residual ≤ 2% of the radius, at least 1.5 px for small pies) and stay within a quarter of the radius
 * of the click.
 */
export function trustedFit(click: Point, fit: { center: Point; r: number; residual: number } | null): boolean {
  if (!fit || !(fit.r > 0)) return false;
  return fit.residual <= Math.max(1.5, 0.02 * fit.r) && dist(click, fit.center) <= 0.25 * fit.r;
}

// A pie's circles keep this many page px apart (and the hole this far inside the edge).
const MIN_RING = 2;

/**
 * Sets a pie's outer radius (`r1`) or its hole (`r0`), page px, kept apart by 2 px; the hole is at least 0 and
 * the edge outside the hole. `polar.radius` follows the edge. Without a ring nothing changes.
 */
export function setPieRadius(polar: PolarSettings, which: 'outer' | 'hole', r: number): void {
  const ring = polar.rings[0];
  if (!ring || !Number.isFinite(r)) return;
  if (which === 'outer') {
    ring.r1 = Math.max(r, ring.r0 + MIN_RING);
    polar.radius = ring.r1;
  } else ring.r0 = Math.min(Math.max(0, r), ring.r1 - MIN_RING);
}

// ---------------------------------------------------------------- calibration

/** The angle calibration around the center (fallback zero and direction while < 2 ticks are typed). */
export function polarAngleCal(polar: PolarSettings): AngleCal | { problem: string } {
  if (!polar.center) return { problem: 'Place the center.' };
  return angleCal(polar.center, polar.angleTicks, { zero: polar.zero, clockwise: polar.clockwise }, polar.angleUnit);
}

const dist = (c: Point | null, p: Point) => (c ? Math.hypot(p.x - c.x, p.y - c.y) : Number.NaN);

/** The radial axis as a 1-D axis: each tick's position is its distance from the center (NaN without one). */
export function polarRadialCal(polar: PolarSettings): AxisCal {
  return {
    scale: polar.radial.scale,
    ticks: polar.radial.ticks.map((k) => ({ pos: dist(polar.center, k), value: k.value })),
  };
}

// axisProblem's words for a straight axis, said for radius ticks.
const RADIAL_WORDS: Record<string, string> = {
  'Add at least two ticks with numeric values.': 'Add at least two radius ticks with numeric values.',
  'Log scale needs positive tick values.': 'Log scale needs positive radius tick values.',
  'Ticks must be at different positions along the axis.':
    'Radius ticks must be at different distances from the center.',
  'Ticks must have different values.': 'Radius ticks must have different values.',
};

/** Why the radial axis cannot give values, or null. */
export function polarRadialProblem(polar: PolarSettings): string | null {
  if (!polar.center) return 'Place the center.';
  const p = axisProblem(polarRadialCal(polar));
  return p === null ? null : (RADIAL_WORDS[p] ?? p);
}

/** Distance from the center (page px) → radial value, or null while the radial axis has a problem. */
export function polarRadialValue(polar: PolarSettings): ((r: number) => number) | null {
  if (polarRadialProblem(polar)) return null;
  return axisValueFn(polarRadialCal(polar));
}

// A radius tick further off the line through the others than this share of their value range gets a warning
// (as on the Plot axes, axes-card.tsx).
const MISFIT = 0.03;

/** A warning about a radius tick off the line through the others, or null. */
export function polarRadialMisfit(polar: PolarSettings): string | null {
  if (polarRadialProblem(polar)) return null;
  const m = axisMisfit(polarRadialCal(polar));
  if (!m || m.miss <= MISFIT) return null;
  const k = polar.radial.ticks[m.index];
  return `Check the radius tick at ${formatNumber(k.value)}: it is ${Math.round(m.miss * 100)}% of the range off the line through the others.`;
}

/** The angle and radial value of a page point, or null unless both calibrations work (hover text). */
export function polarCoords(polar: PolarSettings, p: Point): { theta: number; r: number } | null {
  const cal = polarAngleCal(polar);
  const R = polarRadialValue(polar);
  if ('problem' in cal || !R || !polar.center) return null;
  const c = polar.center;
  return { theta: cal.valueAt(Math.atan2(p.y - c.y, p.x - c.x)), r: R(Math.hypot(p.x - c.x, p.y - c.y)) };
}

// ---------------------------------------------------------------- slices

/** Two boundaries closer than this (radians, 0.5°) would make a slice too thin to see or click. */
export const MIN_SLICE = (0.5 * Math.PI) / 180;

const span = (s: Slice) => s.a1 - s.a0;
const byStart = (a: Slice, b: Slice) => a.a0 - b.a0;
// A slice with a0 in [0, 2π) and the same sweep.
const normalized = (s: Slice): Slice => {
  const a0 = normAngle(s.a0);
  return { ...s, a0, a1: a0 + span(s) };
};
const tidy = (slices: Slice[]) => slices.map(normalized).sort(byStart);

/** The page angles of the slices' edges, in [0, 2π), sorted (one for a single full slice, none for none). */
export function boundariesOf(slices: Slice[]): number[] {
  return slices.map((s) => normAngle(s.a0)).sort((a, b) => a - b);
}

// Angles this close (radians) count as equal: an edge's a1 (a0 + sweep) and the next a0 differ by rounding.
const EPS = 1e-9;

/** The slice covering page angle `a` (its start edge included, its end edge not). */
export function sliceAtAngle(slices: Slice[], a: number): Slice | undefined {
  return slices.find((s) => {
    const d = sweep(s.a0, a);
    return d > TAU - EPS || d < span(s) - EPS;
  });
}

/** The page angle in the middle of a slice, in [0, 2π). */
export function sliceMidAngle(s: Slice): number {
  return normAngle((s.a0 + s.a1) / 2);
}

// Index (in tidy order) of the slice that starts at the boundary nearest `a`.
function nearestBoundary(sorted: Slice[], a: number): number {
  let best = 0;
  sorted.forEach((s, i) => {
    if (Math.abs(angleDiff(s.a0, a)) < Math.abs(angleDiff(sorted[best].a0, a))) best = i;
  });
  return best;
}

/**
 * A boundary added at page angle `a`: the first one makes a single full slice starting there; later ones split
 * the slice they fall in, whose first part keeps its id, name and color while the part after `a` is new (id from
 * `newId`, color from `colorFor`). Within MIN_SLICE of an existing boundary nothing changes (the same array).
 */
export function addBoundary(
  slices: Slice[],
  ringId: string,
  a: number,
  colorFor: (a0: number, a1: number) => Rgb,
  newId: () => string,
): Slice[] {
  const at = normAngle(a);
  if (!slices.length)
    return [
      { id: newId(), ringId, a0: at, a1: at + TAU, rgb: colorFor(at, at + TAU), name: '', printed: null, src: 'user' },
    ];
  if (boundariesOf(slices).some((b) => Math.abs(angleDiff(b, at)) < MIN_SLICE)) return slices;
  const s = sliceAtAngle(slices, at);
  if (!s) return slices;
  const head = sweep(s.a0, at);
  const first: Slice = { ...s, a1: s.a0 + head, src: 'user' };
  const a1 = at + span(s) - head;
  const second: Slice = {
    id: newId(),
    ringId: s.ringId,
    a0: at,
    a1,
    rgb: colorFor(at, a1),
    name: '',
    printed: null,
    src: 'user',
  };
  return tidy(slices.flatMap((x) => (x === s ? [first, second] : [x])));
}

/**
 * The boundary nearest page angle `a` removed: the slices on both sides become one, which keeps the id and
 * name of the one before the boundary and the color of the larger one (`colorFor` when it has none; the color at
 * the merged slice's middle angle may be a label or the smaller part). Removing the only boundary of a
 * single full slice leaves no slices.
 */
export function removeBoundary(slices: Slice[], a: number, colorFor: (a0: number, a1: number) => Rgb): Slice[] {
  if (slices.length <= 1) return [];
  const sorted = tidy(slices);
  const k = nearestBoundary(sorted, a);
  const next = sorted[k];
  const prev = sorted[(k - 1 + sorted.length) % sorted.length];
  const a1 = prev.a0 + span(prev) + span(next);
  const rgb = (span(next) > span(prev) ? next.rgb : prev.rgb) ?? colorFor(prev.a0, a1);
  const merged: Slice = { ...prev, a1, rgb, printed: null, src: 'user' };
  return tidy(sorted.filter((s) => s !== next).map((s) => (s === prev ? merged : s)));
}

/**
 * The boundary nearest page angle `from` moved to `to`, kept at least MIN_SLICE inside the two slices it
 * separates (a `to` past either end stops at the nearer one). A single full slice turns as a whole. The slices
 * that changed take their colors from `colorFor`.
 */
export function moveBoundary(
  slices: Slice[],
  from: number,
  to: number,
  colorFor: (a0: number, a1: number) => Rgb,
): Slice[] {
  if (!slices.length) return slices;
  if (slices.length === 1) {
    const a0 = normAngle(to);
    return [{ ...slices[0], a0, a1: a0 + TAU, rgb: colorFor(a0, a0 + TAU), src: 'user' }];
  }
  const sorted = tidy(slices);
  const k = nearestBoundary(sorted, from);
  const next = sorted[k];
  const prev = sorted[(k - 1 + sorted.length) % sorted.length];
  const both = span(prev) + span(next);
  // The new boundary as a turn from prev's start, inside [MIN_SLICE, both − MIN_SLICE].
  let t = sweep(prev.a0, to);
  if (t > both) t = t - both < TAU - t ? both : 0;
  t = both < 2 * MIN_SLICE ? both / 2 : Math.min(Math.max(t, MIN_SLICE), both - MIN_SLICE);
  const b = prev.a0 + t;
  const p: Slice = { ...prev, a1: b, rgb: colorFor(prev.a0, b), src: 'user' };
  const n: Slice = { ...next, a0: b, a1: b + both - t, rgb: colorFor(b, b + both - t), src: 'user' };
  return tidy(sorted.map((s) => (s === prev ? p : s === next ? n : s)));
}

/** Detected wedges (core/polar/wedges.ts) as slices of a ring, marked 'auto' so re-detection replaces them. */
export function slicesFromWedges(
  wedges: { a0: number; a1: number; rgb: Rgb }[],
  ringId: string,
  newId: () => string,
): Slice[] {
  return tidy(
    wedges.map((w) => ({
      id: newId(),
      ringId,
      a0: w.a0,
      a1: w.a1,
      rgb: w.rgb,
      name: '',
      printed: null,
      src: 'auto' as const,
    })),
  );
}

/**
 * The slices in row order: by ring (the panel's ring order), then from the zero (`polar.zero`) in the chart's
 * direction (`polar.clockwise`). A slice that holds the zero more than SEAM inside comes first; the rest by how far
 * their start edge lies from the zero in that direction, an edge up to SEAM before the zero counting as on it (a
 * detected boundary at 12 o'clock lands a fraction of a degree to either side). Page angles grow clockwise, so a clockwise chart's slice
 * starts at a0 and a counter-clockwise one's at a1. `index` is the row number within its ring (from 0); `name`
 * falls back to "Slice n".
 */
const SEAM = (1.5 * Math.PI) / 180;
export function orderedSlices(polar: PolarSettings): { slice: Slice; index: number; name: string }[] {
  const { zero, clockwise } = polar;
  const key = (s: Slice) => {
    const into = sweep(s.a0, zero);
    if (into > SEAM && into < span(s) - SEAM) return -1;
    const d = clockwise ? sweep(zero, s.a0) : sweep(s.a1, zero);
    return d > TAU - SEAM ? d - TAU : d;
  };
  const ringRank = new Map(polar.rings.map((g, i) => [g.id, i]));
  const rank = (s: Slice) => ringRank.get(s.ringId) ?? polar.rings.length;
  const sorted = polar.slices
    .map((slice) => ({ slice, k: key(slice), g: rank(slice) }))
    .sort((a, b) => a.g - b.g || a.k - b.k);
  const counts = new Map<number, number>();
  return sorted.map(({ slice, g }) => {
    const index = counts.get(g) ?? 0;
    counts.set(g, index + 1);
    return { slice, index, name: slice.name || `Slice ${index + 1}` };
  });
}

/**
 * Where along its middle angle a slice's row number goes: the outermost of a few radii where a box of
 * `half.w` × `half.h` (page px, half sizes) around it holds only the slice's color, so the number does not
 * cover a label printed in the slice. Falls back to 88% of the ring (a slice too thin for the box, or covered).
 */
export function labelRadius(
  img: PixelImage | null,
  c: Point,
  a: number,
  ring: { r0: number; r1: number },
  rgb: Rgb,
  half: { w: number; h: number },
): number {
  const thick = ring.r1 - ring.r0;
  const fallback = ring.r0 + 0.88 * thick;
  if (!img) return fallback;
  const plain = (p: Point) => {
    for (let y = Math.round(p.y - half.h); y <= p.y + half.h; y++)
      for (let x = Math.round(p.x - half.w); x <= p.x + half.w; x++) {
        if (x < 0 || y < 0 || x >= img.width || y >= img.height) return false;
        const i = 4 * (y * img.width + x);
        const d = Math.hypot(img.data[i] - rgb[0], img.data[i + 1] - rgb[1], img.data[i + 2] - rgb[2]);
        if (d > 40) return false;
      }
    return true;
  };
  for (const f of [0.85, 0.72, 0.6, 0.48, 0.36]) {
    const r = ring.r0 + f * thick;
    if (plain({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) })) return r;
  }
  return fallback;
}
