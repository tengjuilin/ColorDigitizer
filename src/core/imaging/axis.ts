// One-dimensional axis calibration (pure), shared by the Plot, Polar and Map tools: typed ticks at positions
// along an axis (t across the plot area, or a radius) → a value function and its inverse. Unlike a colorbar
// (tick to tick), a chart axis is a least-squares line per segment between axis breaks: a tick placed a pixel
// off then moves the line a little instead of bending it, and the misfit check can name the odd tick out.

/** An axis to calibrate: ticks at positions `pos` carrying `value`, and the gaps of a broken axis. */
export interface AxisCal {
  scale: 'linear' | 'log10';
  ticks: { pos: number; value: number }[];
  breaks?: { t0: number; t1: number }[];
}

/** A stretch of the axis between breaks (t0 = −∞ before the first one, t1 = +∞ after the last). */
export interface AxisSegment {
  t0: number;
  t1: number;
  ticks: { pos: number; value: number }[];
}

/** A fitted segment: value (log10 of it on a log axis) = a + b · pos. */
interface FitSegment extends AxisSegment {
  a: number;
  b: number;
}

const isLog = (cal: AxisCal) => cal.scale === 'log10';

// Breaks in axis order, each with t0 < t1.
function sortedBreaks(cal: AxisCal) {
  return (cal.breaks ?? [])
    .filter((b) => Number.isFinite(b.t0) && Number.isFinite(b.t1))
    .map((b) => ({ t0: Math.min(b.t0, b.t1), t1: Math.max(b.t0, b.t1) }))
    .sort((p, q) => p.t0 - q.t0);
}

/**
 * The axis split at its breaks. A tick belongs to the segment whose closed range holds its position; a tick
 * inside a break's gap belongs to none (it cannot be told which side it calibrates).
 */
export function axisSegments(cal: AxisCal): AxisSegment[] {
  const breaks = sortedBreaks(cal);
  const ends = [Number.NEGATIVE_INFINITY, ...breaks.flatMap((b) => [b.t0, b.t1]), Number.POSITIVE_INFINITY];
  const out: AxisSegment[] = [];
  for (let i = 0; i < ends.length; i += 2) {
    const [t0, t1] = [ends[i], ends[i + 1]];
    out.push({ t0, t1, ticks: cal.ticks.filter((k) => k.pos >= t0 && k.pos <= t1) });
  }
  return out;
}

// Ticks a fit can use: finite position and value (positive on a log axis), as {pos, y} with y in fit space.
const usable = (cal: AxisCal, ticks: AxisSegment['ticks']) =>
  ticks
    .filter((k) => Number.isFinite(k.pos) && Number.isFinite(k.value) && (!isLog(cal) || k.value > 0))
    .map((k) => ({ pos: k.pos, y: isLog(cal) ? Math.log10(k.value) : k.value }));

// Below this share of their size, numbers differ only by rounding (doubles hold about 16 digits).
const DUST = 1e-12;

// Largest minus smallest, or 0 for numbers that are equal but for rounding. Relative to their size: an axis in
// attomoles (1e-18) or below is as good as one from 0 to 100.
function spread(v: number[]) {
  const range = Math.max(...v) - Math.min(...v);
  return range > DUST * Math.max(...v.map(Math.abs)) ? range : 0;
}

// Least-squares line y = a + b · pos, or null when the positions or the values do not vary (or the line is
// flat: values that rise and fall back alike).
function leastSquares(pts: { pos: number; y: number }[]) {
  if (pts.length < 2) return null;
  const width = spread(pts.map((p) => p.pos));
  const rise = spread(pts.map((p) => p.y));
  if (!width || !rise) return null;
  const mp = pts.reduce((s, p) => s + p.pos, 0) / pts.length;
  const my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  let spp = 0;
  let spy = 0;
  for (const p of pts) {
    spp += (p.pos - mp) ** 2;
    spy += (p.pos - mp) * (p.y - my);
  }
  const b = spy / spp;
  if (!(Math.abs(b) * width > DUST * rise)) return null;
  return { a: my - b * mp, b };
}

/**
 * Why the axis cannot give values, or null. Every segment needs two ticks with numeric values at different
 * positions (and values that differ, else no value could be placed), and a log axis positive values.
 */
export function axisProblem(cal: AxisCal): string | null {
  const valid = cal.ticks.filter((k) => Number.isFinite(k.pos) && Number.isFinite(k.value));
  if (valid.length < 2) return 'Add at least two ticks with numeric values.';
  if (isLog(cal) && valid.some((k) => k.value <= 0)) return 'Log scale needs positive tick values.';
  const segments = axisSegments(cal);
  for (const s of segments) {
    const pts = usable(cal, s.ticks);
    if (new Set(pts.map((p) => p.pos.toFixed(6))).size < 2)
      return segments.length > 1
        ? 'Add two ticks on each side of the axis break.'
        : 'Ticks must be at different positions along the axis.';
    if (!leastSquares(pts)) return 'Ticks must have different values.';
  }
  return null;
}

function fitSegments(cal: AxisCal): FitSegment[] | null {
  if (axisProblem(cal)) return null;
  return axisSegments(cal).map((s) => ({ ...s, ...leastSquares(usable(cal, s.ticks))! }));
}

/**
 * Position → value: a least-squares line through each segment's ticks (in log10 for a log axis), extrapolated
 * past the outer ticks; NaN inside a break's gap. Null when `axisProblem` names a problem.
 */
export function axisValueFn(cal: AxisCal): ((pos: number) => number) | null {
  const segs = fitSegments(cal);
  if (!segs) return null;
  const log = isLog(cal);
  return (pos: number) => {
    const s = segs.find((g) => pos >= g.t0 && pos <= g.t1);
    if (!s) return Number.NaN;
    const y = s.a + s.b * pos;
    return log ? 10 ** y : y;
  };
}

/**
 * Value → position, the inverse of `axisValueFn`: the segment whose range of values holds the value (the outer
 * segments run on to ±∞). NaN for a value no segment shows (one the break cut out, or ≤ 0 on a log axis).
 */
export function axisPosFn(cal: AxisCal): ((value: number) => number) | null {
  const segs = fitSegments(cal);
  if (!segs) return null;
  const log = isLog(cal);
  return (value: number) => {
    const y = log ? Math.log10(value) : value;
    if (!Number.isFinite(y)) return Number.NaN;
    for (const s of segs) {
      const pos = (y - s.a) / s.b;
      // (a hair of slack: a value at a break's edge maps back onto it)
      const eps = 1e-9 * Math.max(1, Math.abs(pos));
      if (pos >= s.t0 - eps && pos <= s.t1 + eps) return pos;
    }
    return Number.NaN;
  };
}

/** The tick that fits its axis worst (axisMisfit). */
export interface AxisMisfit {
  /** Its index in `cal.ticks`. */
  index: number;
  /** How far it is off the line through the others, as a share of the value range (log10 on a log axis). */
  miss: number;
  /** Other ticks that explain the misfit about as well: when there are any, the wrong one cannot be told. */
  rivals: number[];
}

// Leaving out a tick explains the misfit about as well as the best one when what is left of it is within this
// share of the whole. One misread label among four even ticks leaves about half for every other tick.
const RIVAL = 0.2;

/**
 * The tick to check: the one without which the others lie best on a line, in its segment of the axis. Not the
 * one furthest off the line through the others: an end tick is far off a line that a misread neighbour tilts
 * (0, 40, 160, 120: 120 is further off than 160, but only without 160 are the others even). Three ticks fit
 * without any one of them, so there the others are `rivals` and `index` is the one with the largest miss.
 * Null when no segment has 3 usable ticks: two always lie on their line. A misread label ("25" for "2.5") or a
 * tick placed on the wrong mark shows up here.
 */
export function axisMisfit(cal: AxisCal): AxisMisfit | null {
  let worst: AxisMisfit | null = null;
  for (const s of axisSegments(cal)) {
    const ticks = s.ticks.filter((k) => usable(cal, [k]).length);
    const pts = usable(cal, ticks);
    if (pts.length < 3) continue;
    const range = spread(pts.map((p) => p.y)) || 1;
    // What a line leaves of the points, as a share of the range.
    const off = (p: { pos: number; y: number }, fit: { a: number; b: number }) =>
      Math.abs(p.y - (fit.a + fit.b * p.pos)) / range;
    const left = (of: typeof pts, fit: { a: number; b: number }) => Math.hypot(...of.map((p) => off(p, fit)));
    const without = pts.flatMap((p, i) => {
      const rest = pts.filter((_, j) => j !== i);
      const fit = leastSquares(rest);
      return fit ? [{ index: cal.ticks.indexOf(ticks[i]), miss: off(p, fit), left: left(rest, fit) }] : [];
    });
    if (!without.length) continue;
    const all = leastSquares(pts);
    // (a flat line through every tick is no fit: then the ticks are off by their whole range)
    const slack = RIVAL * (all ? left(pts, all) : 1);
    const least = Math.min(...without.map((t) => t.left));
    const suspects = without.filter((t) => t.left <= least + slack).sort((p, q) => q.miss - p.miss);
    const [{ index, miss }, ...others] = suspects;
    if (!worst || miss > worst.miss) worst = { index, miss, rivals: others.map((t) => t.index) };
  }
  return worst;
}

/** How a message names the tick of a misfit, or all it may be: "tick at 160 is", "ticks at 0, at 10, at 200: one of them is". */
export function misfitTicks({ index, rivals }: AxisMisfit, name: (index: number) => string): string {
  if (!rivals.length) return `tick ${name(index)} is`;
  const all = [index, ...rivals].sort((a, b) => a - b).map(name);
  return `ticks ${all.join(', ')}: one of them is`;
}

// Drops floating-point dust from a filled value: 0.30000000000000004 → 0.3, and −5.55e-17 → 0 when the steps
// are far larger (`step`; not on an axis whose own values are that small).
const clean = (v: number, step = 0) => (Math.abs(v) < 1e-9 * step ? 0 : Number.parseFloat(v.toPrecision(12)));

/**
 * Values for evenly spaced tick marks at positions `pos` from two or more typed ones (`known`: index into
 * `pos` and value): arithmetic steps on a linear axis, geometric steps on a log10 one. A mark's step number
 * comes from its position, so a mark the finder missed leaves a hole rather than shifting the values. Null
 * when the marks are not evenly spaced, or the typed values are not even steps (each within 1% of a step of
 * the line through them), or there are fewer than two of them at different marks. Typed values are kept.
 */
export function fillTickValues(
  pos: number[],
  known: { i: number; value: number }[],
  scale: 'linear' | 'log10',
): number[] | null {
  const log = scale === 'log10';
  if (pos.length < 2 || !pos.every(Number.isFinite)) return null;
  const sorted = [...pos].sort((a, b) => a - b);
  const gaps = sorted
    .slice(1)
    .map((p, i) => p - sorted[i])
    .sort((a, b) => a - b);
  const spacing = gaps[Math.floor((gaps.length - 1) / 2)];
  if (!(spacing > 0)) return null;
  const steps = pos.map((p) => (p - sorted[0]) / spacing);
  const rank = steps.map(Math.round);
  // A mark a third of a step off the even comb is no even spacing.
  if (steps.some((s, i) => Math.abs(s - rank[i]) > 0.3)) return null;
  const typed = known.filter((k) => Number.isInteger(k.i) && k.i >= 0 && k.i < pos.length);
  if (typed.some((k) => !Number.isFinite(k.value) || (log && k.value <= 0))) return null;
  const pts = typed.map((k) => ({ pos: rank[k.i], y: log ? Math.log10(k.value) : k.value }));
  if (new Set(pts.map((p) => p.pos)).size < 2) return null;
  const fit = leastSquares(pts);
  if (!fit) return null;
  if (pts.some((p) => Math.abs(p.y - (fit.a + fit.b * p.pos)) > 0.01 * Math.abs(fit.b))) return null;
  const byIndex = new Map(typed.map((k) => [k.i, k.value]));
  return rank.map((r, i) => {
    const v = byIndex.get(i);
    if (v !== undefined) return v;
    const y = fit.a + fit.b * r;
    return log ? clean(10 ** y) : clean(y, Math.abs(fit.b));
  });
}
