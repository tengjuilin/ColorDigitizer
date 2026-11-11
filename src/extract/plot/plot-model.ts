// Plot tool, model (pure): axes from two calibration points, which way bars stand, categories from the points'
// positions, and a panel's values. Every value is read along one page direction (axis-aligned): a value axis
// whose two points lie one above the other reads page y, so a bar top gives the same value wherever along it
// the user clicks. Reads no pixels, so computeResult needs no cache.

import { axisValueFn } from '../../core/axis.ts';
import type {
  ErrorResult,
  Orientation,
  Panel,
  PlotAxis,
  PlotCategory,
  PlotPointValue,
  PlotResult,
  PlotSettings,
  Point,
} from '../../types/index.ts';

/** Which axes a plot type needs, with the names used in problems and the Axes card. */
export type PlotAxisKey = 'value' | 'x' | 'y';
export const AXIS_NAMES: Record<PlotAxisKey, string> = { value: 'value', x: 'x', y: 'y' };

export function axesOf(plot: PlotSettings): PlotAxisKey[] {
  return plot.kind === 'bar' ? ['value'] : ['x', 'y'];
}

// Two calibration points closer than this along their direction, page px, cannot calibrate.
const MIN_APART = 2;

/** The page direction an axis reads (where its two points lie furthest apart), or null without two points. */
export function axisDir(axis: PlotAxis): 'x' | 'y' | null {
  if (axis.points.length < 2) return null;
  const [a, b] = axis.points;
  return Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? 'x' : 'y';
}

/** Why `key`'s axis gives no values, or null. */
export function axisProblem(plot: PlotSettings, key: PlotAxisKey): string | null {
  const axis = plot[key];
  const name = AXIS_NAMES[key];
  if (axis.points.length < 2) return `Place two points on the ${name} axis.`;
  const [a, b] = axis.points;
  if (!Number.isFinite(a.value) || !Number.isFinite(b.value)) return `Type the values of the ${name} axis points.`;
  if (a.value === b.value) return `Give the two ${name} axis points different values.`;
  if (axis.scale === 'log10' && (a.value <= 0 || b.value <= 0)) return `A log ${name} axis needs positive values.`;
  const dir = axisDir(axis)!;
  if (Math.abs(b[dir] - a[dir]) < MIN_APART) return `Place the two ${name} axis points apart.`;
  return null;
}

/** Page point → value along `key`'s axis, or null while it has a problem. */
export function axisValue(plot: PlotSettings, key: PlotAxisKey): ((p: Point) => number) | null {
  if (axisProblem(plot, key)) return null;
  const axis = plot[key];
  const dir = axisDir(axis)!;
  const fn = axisValueFn({ scale: axis.scale, ticks: axis.points.map((k) => ({ pos: k[dir], value: k.value })) });
  if (!fn) return null;
  // A value within a billionth of the points' values of 0 is 0 (a bar standing on the axis, after rounding).
  const tiny = 1e-9 * Math.max(...axis.points.map((k) => Math.abs(k.value)));
  return (p) => {
    const v = fn(p[dir]);
    return Math.abs(v) < tiny ? 0 : v;
  };
}

/** Which way a bar plot's bars stand: vertical when its value axis reads page y; null before it has two points. */
export function orientationOf(plot: PlotSettings): Orientation | null {
  const dir = axisDir(plot.value);
  return dir === null ? null : dir === 'y' ? 'vertical' : 'horizontal';
}

/** Problems that keep a panel from having results (the first one is shown). */
export function plotProblem(panel: Panel): string | null {
  const plot = panel.plot;
  for (const key of axesOf(plot)) {
    const problem = axisProblem(plot, key);
    if (problem) return problem;
  }
  if (plot.kind !== 'bar' && axisDir(plot.x) === axisDir(plot.y))
    return 'Place the x axis points side by side and the y axis points one above the other.';
  if (!plot.points.length) return 'Add points.';
  return null;
}

// Gaps between neighbouring positions at most this share of their whole spread (and 2 px) are "the same place":
// a bar top and its error bar ends clicked on its middle.
const SAME_PLACE = 0.015;
// Gaps at least this many times the next smaller one start a new category: grouped bars side by side are a
// bar width apart (31 px in the bar-grouped fixture) and the groups 1.75 bar widths (55 px).
const JUMP = 1.5;

/**
 * Split points of sorted values into k contiguous groups with the least sum of squared distances to their
 * group's mean (optimal 1-D k-means by dynamic programming): the index of each group's first value after the
 * first. Groups of evenly spaced categories come out whole even when the gaps inside a category are as wide as
 * those between categories (two of three grouped series placed so far).
 */
function kMeansBreaks(v: number[], k: number): number[] {
  const n = v.length;
  const s1 = [0];
  const s2 = [0];
  for (const x of v) {
    s1.push(s1[s1.length - 1] + x);
    s2.push(s2[s2.length - 1] + x * x);
  }
  // Squared deviation of v[i..j] (inclusive) from its mean.
  const cost = (i: number, j: number) => {
    const m = j - i + 1;
    const s = s1[j + 1] - s1[i];
    return s2[j + 1] - s2[i] - (s * s) / m;
  };
  // best[g][j]: least cost of v[0..j] in g + 1 groups; from[g][j]: where its last group starts.
  const best = [v.map((_, j) => cost(0, j))];
  const from: number[][] = [v.map(() => 0)];
  for (let g = 1; g < k; g++) {
    best.push(new Array(n).fill(Number.POSITIVE_INFINITY));
    from.push(new Array(n).fill(0));
    for (let j = g; j < n; j++)
      for (let i = g; i <= j; i++) {
        const c = best[g - 1][i - 1] + cost(i, j);
        if (c < best[g][j]) [best[g][j], from[g][j]] = [c, i];
      }
  }
  const starts: number[] = [];
  for (let g = k - 1, j = n - 1; g > 0; g--) {
    const i = from[g][j];
    starts.unshift(i);
    j = i - 1;
  }
  return starts;
}

/**
 * Groups positions along the category axis into categories, numbered in axis order; returns each position's
 * category. With `count`, the best split into that many groups (kMeansBreaks). Otherwise the gaps wider than
 * "the same place" split them when they are all about as wide (one point per bar), else only the gaps from the
 * largest jump between gap widths up (bar tops, error bars and dots of each category sit closer than the
 * categories).
 */
export function groupByPosition(pos: number[], count: number | null = null): number[] {
  const n = pos.length;
  if (!n) return [];
  const order = pos.map((_, i) => i).sort((a, b) => pos[a] - pos[b]);
  const gaps = order.slice(1).map((i, k) => ({ k, d: pos[i] - pos[order[k]] }));
  let breaks: Set<number>;
  if (count !== null) {
    const k = Math.min(Math.max(1, Math.round(count)), n);
    // A group starting at sorted index i breaks the gap before it, gap i − 1.
    breaks = new Set(
      kMeansBreaks(
        order.map((i) => pos[i]),
        k,
      ).map((i) => i - 1),
    );
  } else {
    const spread = pos[order[n - 1]] - pos[order[0]];
    const big = gaps.filter((g) => g.d > Math.max(2, SAME_PLACE * spread)).sort((a, b) => a.d - b.d);
    let from = 0;
    let jump = JUMP;
    for (let i = 0; i + 1 < big.length; i++)
      if (big[i + 1].d / big[i].d >= jump) [jump, from] = [big[i + 1].d / big[i].d, i + 1];
    breaks = new Set(big.slice(from).map((g) => g.k));
  }
  const out = new Array<number>(n);
  let c = 0;
  order.forEach((i, k) => {
    if (k > 0 && breaks.has(k - 1)) c++;
    out[i] = c;
  });
  return out;
}

/** The name of category (axes group) i: the user's, or "Axes group i + 1". */
export function categoryName(plot: PlotSettings, i: number) {
  return plot.categoryNames[i]?.trim() || `Axes group ${i + 1}`;
}

/** A bar plot's categories and each point's category (by point id); empty before the value axis has a direction. */
export function categoriesOf(plot: PlotSettings): { categories: PlotCategory[]; of: Map<string, number> } {
  const dir = axisDir(plot.value);
  if (plot.kind !== 'bar' || !dir) return { categories: [], of: new Map() };
  const across = dir === 'y' ? 'x' : 'y';
  const pos = plot.points.map((q) => q[across]);
  const groups = groupByPosition(pos, plot.categoryCount);
  const n = groups.length ? Math.max(...groups) + 1 : 0;
  const categories = Array.from({ length: n }, (_, i) => {
    const at = pos.filter((_, k) => groups[k] === i);
    return { name: categoryName(plot, i), at: at.reduce((s, v) => s + v, 0) / at.length };
  });
  return { categories, of: new Map(plot.points.map((q, k) => [q.id, groups[k]])) };
}

/**
 * The panel's values. Bar plots: points by category, then series (in the card's order), then position across
 * the bars. Scatter: by series, in the order placed. Line: by series, along x.
 */
export function plotResult(panel: Panel): PlotResult | ErrorResult {
  const problem = plotProblem(panel);
  if (problem) return { error: problem };
  const plot = panel.plot;
  const seriesNo = new Map(plot.series.map((s, i) => [s.id, i]));
  const rank = (id: string) => seriesNo.get(id) ?? plot.series.length;
  if (plot.kind === 'bar') {
    const V = axisValue(plot, 'value')!;
    const orientation = orientationOf(plot);
    const across = orientation === 'vertical' ? 'x' : 'y';
    const { categories, of } = categoriesOf(plot);
    const points: PlotPointValue[] = plot.points
      .map((q) => ({ q, category: of.get(q.id) ?? 0 }))
      .sort((a, b) => a.category - b.category || rank(a.q.seriesId) - rank(b.q.seriesId) || a.q[across] - b.q[across])
      .map(({ q, category }) => ({ id: q.id, seriesId: q.seriesId, category, value: V(q), x: null, y: null }));
    return { tool: 'plot', kind: 'bar', orientation, categories, points, axisProblems: [] };
  }
  const X = axisValue(plot, 'x')!;
  const Y = axisValue(plot, 'y')!;
  const points: PlotPointValue[] = plot.points
    .map((q, i) => ({ id: q.id, seriesId: q.seriesId, category: null, value: null, x: X(q), y: Y(q), i }))
    .sort((a, b) => rank(a.seriesId) - rank(b.seriesId) || (plot.kind === 'line' ? a.x - b.x : a.i - b.i))
    .map(({ i: _, ...p }) => p);
  return { tool: 'plot', kind: plot.kind, orientation: null, categories: [], points, axisProblems: [] };
}

// Series colors when none was picked from the figure (Okabe–Ito, readable on light and dark figures).
const PALETTE = ['#0072b2', '#e69f00', '#009e73', '#d55e00', '#cc79a7', '#56b4e9', '#f0e442', '#000000'];

/** The color a series is drawn in: its picked color, else the palette's by its place in the list. */
export function seriesHex(plot: PlotSettings, seriesId: string): string {
  const i = plot.series.findIndex((s) => s.id === seriesId);
  const rgb = plot.series[i]?.rgb;
  if (rgb) return `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  return PALETTE[Math.max(0, i) % PALETTE.length];
}
