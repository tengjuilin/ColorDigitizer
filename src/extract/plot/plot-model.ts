// Plot tool, model (pure): axes from two calibration points, which way bars stand, categories from the points'
// positions (a series has one point per category: its center value, or an error end in a series of its own),
// and a panel's values. Every value is read along one page direction (axis-aligned): a value axis
// whose two points lie one above the other reads page y, so a bar top gives the same value wherever along it
// the user clicks. Reads no pixels, so computeResult needs no cache.

import { type AxisMisfit, axisMisfit, axisValueFn, axisProblem as calProblem } from '../../core/axis.ts';
import type {
  AxisTick,
  ErrorResult,
  Orientation,
  Panel,
  PlotAxis,
  PlotCategory,
  PlotClash,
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

/** Values a new axis point gets: 0 for the first, 1 for the second (0 at the low end once both are placed). */
export const AXIS_DEFAULTS = [0, 1] as const;

/** A point nobody has given a value yet. Only while the axis is being placed: project files leave it out. */
type DefaultTick = AxisTick & { isDefault?: true };

/** Gives a new point the default value of its place. */
export function setDefaultValue(tick: AxisTick, value: number): void {
  tick.value = value;
  (tick as DefaultTick).isDefault = true;
}

/** The user has typed into the point's field: its value is theirs, also when it equals the default. */
export function markTyped(tick: AxisTick): void {
  delete (tick as DefaultTick).isDefault;
}

/** An axis' points with the low end first (left to right, or bottom to top); placement order before two. */
export function axisPointsLowFirst(axis: PlotAxis): AxisTick[] {
  const dir = axisDir(axis);
  if (!dir) return [...axis.points];
  return [...axis.points].sort((a, b) => (dir === 'x' ? a.x - b.x : b.y - a.y));
}

/**
 * After the second point is placed: when neither value has been typed (setDefaultValue, markTyped), 0 goes to the
 * low end and 1 to the high end, so an axis whose top tick was clicked first still reads up. Values the user typed
 * stay, a typed 0 on the top tick of an axis of negative values included.
 */
export function settleAxisDefaults(axis: PlotAxis): void {
  if (axis.points.length !== 2 || !axis.points.every((k: DefaultTick) => k.isDefault)) return;
  const [lo, hi] = axisPointsLowFirst(axis);
  lo.value = AXIS_DEFAULTS[0];
  hi.value = AXIS_DEFAULTS[1];
}

/** Why `key`'s axis gives no values, or null. */
export function axisProblem(plot: PlotSettings, key: PlotAxisKey): string | null {
  const axis = plot[key];
  const name = AXIS_NAMES[key];
  if (axis.points.length < 2) return `Place two points on the ${name} axis.`;
  const [a, b] = axis.points;
  if (!Number.isFinite(a.value) || !Number.isFinite(b.value)) return `Type the values of the ${name} axis points.`;
  if (a.value === b.value) return `Give the two ${name} axis points different values.`;
  // The agent reads more than two ticks: those after the first two must fit as well (a 0 on a log axis does not).
  if (axis.scale === 'log10' && axis.points.some((k) => k.value <= 0))
    return `A log ${name} axis needs positive values.`;
  const dir = axisDir(axis)!;
  if (Math.abs(b[dir] - a[dir]) < MIN_APART) return `Place the two ${name} axis points apart.`;
  if (calProblem(calOf(axis, dir))) return `The ${name} axis points do not fit one line. Check their values.`;
  return null;
}

const calOf = (axis: PlotAxis, dir: 'x' | 'y') => ({
  scale: axis.scale,
  ticks: axis.points.map((k) => ({ pos: k[dir], value: k.value })),
});

/** Page point → value along `key`'s axis, or null while it has a problem. */
export function axisValue(plot: PlotSettings, key: PlotAxisKey): ((p: Point) => number) | null {
  if (axisProblem(plot, key)) return null;
  const axis = plot[key];
  const dir = axisDir(axis)!;
  const fn = axisValueFn(calOf(axis, dir));
  if (!fn) return null;
  // A value within a billionth of the points' values of 0 is 0 (a bar standing on the axis, after rounding).
  // Not on a log axis, which has no 0 and can span more than nine decades.
  const tiny = axis.scale === 'log10' ? 0 : 1e-9 * Math.max(...axis.points.map((k) => Math.abs(k.value)));
  return (p) => {
    const v = fn(p[dir]);
    return Math.abs(v) < tiny ? 0 : v;
  };
}

/**
 * The tick of `key`'s axis that does not fit the others (axisMisfit), and the ones it may be instead. Null while the axis has a problem or only two ticks, which always lie on their line.
 */
export function plotAxisMisfit(plot: PlotSettings, key: PlotAxisKey): AxisMisfit | null {
  if (axisProblem(plot, key)) return null;
  const axis = plot[key];
  const dir = axisDir(axis)!;
  return axisMisfit(calOf(axis, dir));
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
// a bar top and its error bar ends clicked on its middle (used only when no count is known).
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

// Pull of a series' offset towards 0, per point (see alignSeries): settles a lone point on the nearest category
// and is too weak to matter once two points give an offset. An offset against the legend order pulls this many
// times harder.
const OFFSET_PULL = 0.05;
const AGAINST_ORDER = 20;

/**
 * The categories (indexes into `mid`, increasing) of a series' sorted positions `v`, with fewer points than
 * categories. Grouped bars sit at a fixed offset from the categories' middles, so the fit is the order-keeping
 * assignment with the least spread of v − mid around their mean (plus OFFSET_PULL × the mean²): each offset
 * pos − mid is tried, the best assignment for it found by dynamic programming, and the cheapest kept.
 * Offsets repeat every category spacing (LNP-B at Day 1 and Day 7 fits PBS's Day 1 and Day 7 shifted right as
 * well as its Day 3 and Day 14 shifted left), so `side` says where the legend order puts the series: +1 after
 * the middles along the page, −1 before, 0 unknown (user, 2026-11-10). A series drawn on another one's elements
 * (error ends on their bars, which the agent adds after all the bars) stands at that one's offset, on whichever
 * side that is: the legend order says nothing about an offset in `taken`.
 */
function alignSeries(v: number[], mid: number[], side: -1 | 0 | 1, taken: number[]): number[] {
  const m = v.length;
  const k = mid.length;
  // The least Σ (v − mid − d)² assignment for an offset d.
  const assign = (d: number) => {
    const sq = (a: number, j: number) => (v[a] - mid[j] - d) ** 2;
    // best[a][j]: least cost of points 0 … a with point a in category j; from[a][j]: point a − 1's category.
    const best = [mid.map((_, j) => sq(0, j))];
    const from: number[][] = [mid.map(() => -1)];
    for (let a = 1; a < m; a++) {
      const row = new Array<number>(k).fill(Number.POSITIVE_INFINITY);
      const back = new Array<number>(k).fill(-1);
      let lo = Number.POSITIVE_INFINITY;
      let loAt = -1;
      for (let j = 1; j < k; j++) {
        if (best[a - 1][j - 1] < lo) [lo, loAt] = [best[a - 1][j - 1], j - 1];
        if (loAt >= 0) [row[j], back[j]] = [lo + sq(a, j), loAt];
      }
      best.push(row);
      from.push(back);
    }
    const out = new Array<number>(m);
    let j = best[m - 1].indexOf(Math.min(...best[m - 1]));
    for (let a = m - 1; a >= 0; a--) {
      out[a] = j;
      j = from[a][j];
    }
    return out;
  };
  // Clicks stray from their element's middle, but by less than a quarter of the way to the next offset (the first
  // one of the next category included).
  const spacing = k > 1 ? (mid[k - 1] - mid[0]) / (k - 1) : 0;
  const offsets = [...taken].sort((a, b) => a - b);
  const gaps = offsets.map((o, i) => (i + 1 < offsets.length ? offsets[i + 1] : offsets[0] + spacing) - o);
  const near = 0.25 * Math.min(spacing, ...gaps.filter((g) => g > SAME_PLACE * spacing));
  const onAnother = (mean: number) => offsets.some((o) => Math.abs(mean - o) <= near);
  const cost = (cats: number[]) => {
    const r = cats.map((j, a) => v[a] - mid[j]);
    const mean = r.reduce((s, x) => s + x, 0) / m;
    const pull = OFFSET_PULL * (side * mean < 0 && !onAnother(mean) ? AGAINST_ORDER : 1);
    return r.reduce((s, x) => s + (x - mean) ** 2, 0) + pull * m * mean * mean;
  };
  let best: { cats: number[]; c: number } | null = null;
  for (const d of [0, ...v.flatMap((x) => mid.map((y) => x - y))]) {
    const cats = assign(d);
    const c = cost(cats);
    if (!best || c < best.c - 1e-9) best = { cats, c };
  }
  return best!.cats;
}

/**
 * Categories from the series, each with one point per category: the series with the most points (k) are "full",
 * their points in axis order are categories 0 … k − 1, and the categories' middles are the means of those. Each
 * other series is fitted onto them in order (alignSeries). Returns each position's category. Unlike k-means on
 * all the positions, a point clicked anywhere on its bar stays in it: k-means moved a top clicked 12 px off the
 * middle of a 31 px bar into the next category (the bar-grouped fixture, two of three series placed).
 * `rank` is each series' place in the legend; with `ordered` (vertical bars) a series later in the legend than
 * every full one sits right of them in its category, one earlier left (Prism, matplotlib and ggplot draw
 * grouped bars so). Horizontal bars have no such rule (matplotlib's barh and Prism stack them opposite ways).
 */
function groupBySeries(pos: number[], seriesOf: string[], rank: (id: string) => number, ordered: boolean): number[] {
  const bySeries = new Map<string, number[]>();
  pos.forEach((_, i) => {
    const list = bySeries.get(seriesOf[i]) ?? [];
    list.push(i);
    bySeries.set(seriesOf[i], list);
  });
  const lists = [...bySeries.values()].map((l) => l.sort((a, b) => pos[a] - pos[b]));
  const k = Math.max(0, ...lists.map((l) => l.length));
  const full = lists.filter((l) => l.length === k);
  const mid = Array.from({ length: k }, (_, j) => full.reduce((s, l) => s + pos[l[j]], 0) / full.length);
  const fullRanks = full.map((l) => rank(seriesOf[l[0]]));
  const sideOf = (id: string): -1 | 0 | 1 => {
    if (!ordered) return 0;
    const r = rank(id);
    return fullRanks.every((f) => r > f) ? 1 : fullRanks.every((f) => r < f) ? -1 : 0;
  };
  const offsets = full.map((l) => l.reduce((s, i, j) => s + pos[i] - mid[j], 0) / k);
  const out = new Array<number>(pos.length);
  for (const l of lists) {
    const cats =
      l.length === k
        ? l.map((_, j) => j)
        : alignSeries(
            l.map((i) => pos[i]),
            mid,
            sideOf(seriesOf[l[0]]),
            offsets,
          );
    l.forEach((i, a) => {
      out[i] = cats[a];
    });
  }
  return out;
}

/** A series' place in the Datasets list (one not in it comes last). */
function seriesRank(plot: PlotSettings): (id: string) => number {
  const no = new Map(plot.series.map((s, i) => [s.id, i]));
  return (id) => no.get(id) ?? plot.series.length;
}

/** The most points any one series has: as many categories as that, since a series has one point per category. */
export function mostPerSeries(plot: PlotSettings): number {
  const n = new Map<string, number>();
  for (const q of plot.points) n.set(q.seriesId, (n.get(q.seriesId) ?? 0) + 1);
  return Math.max(0, ...n.values());
}

/**
 * A bar plot's categories and each point's category (by point id); empty before the value axis has a direction.
 * As many categories as the series with the most points (groupBySeries), or as the user's count when it differs
 * (k-means on the positions, which can put two points of a series in one category: a clash).
 */
export function categoriesOf(plot: PlotSettings): { categories: PlotCategory[]; of: Map<string, number> } {
  const dir = axisDir(plot.value);
  if (plot.kind !== 'bar' || !dir) return { categories: [], of: new Map() };
  const across = dir === 'y' ? 'x' : 'y';
  const pos = plot.points.map((q) => q[across]);
  const most = mostPerSeries(plot);
  const groups =
    plot.categoryCount === null || plot.categoryCount === most
      ? groupBySeries(
          pos,
          plot.points.map((q) => q.seriesId),
          seriesRank(plot),
          dir === 'y',
        )
      : groupByPosition(pos, plot.categoryCount);
  const n = groups.length ? Math.max(...groups) + 1 : 0;
  const categories = Array.from({ length: n }, (_, i) => {
    const at = pos.filter((_, k) => groups[k] === i);
    return { name: categoryName(plot, i), at: at.reduce((s, v) => s + v, 0) / at.length };
  });
  return { categories, of: new Map(plot.points.map((q, k) => [q.id, groups[k]])) };
}

/** Series with more than one point in a category (a count too small, or two clicks on one bar), in plot order. */
export function clashesOf(plot: PlotSettings, of: Map<string, number>): PlotClash[] {
  const n = new Map<string, PlotClash>();
  for (const q of plot.points) {
    const category = of.get(q.id);
    if (category === undefined) continue;
    const key = `${q.seriesId}|${category}`;
    const c = n.get(key) ?? { seriesId: q.seriesId, category, count: 0 };
    c.count++;
    n.set(key, c);
  }
  const rank = seriesRank(plot);
  return [...n.values()]
    .filter((c) => c.count > 1)
    .sort((a, b) => a.category - b.category || rank(a.seriesId) - rank(b.seriesId));
}

// A click this share of the category spacing from a point of its own series, or closer, is on the same bar.
const SAME_BAR = 0.4;

/**
 * The point of `seriesId` a click at `p` lands on the category of (so Add points moves it instead of adding a
 * second), or null to add one. Measured across the bars to the series' nearest point, within SAME_BAR of the
 * spacing (the closest of the category middles and of the series' own points; a skipped bar is two apart), or
 * within `tolOne` page px while there is no spacing yet.
 */
export function sameGroupPoint(plot: PlotSettings, seriesId: string, p: Point, tolOne: number): string | null {
  const dir = axisDir(plot.value);
  if (plot.kind !== 'bar' || !dir) return null;
  const across = dir === 'y' ? 'x' : 'y';
  const own = plot.points.filter((q) => q.seriesId === seriesId);
  if (!own.length) return null;
  const gapsOf = (v: number[]) => {
    const s = [...v].sort((a, b) => a - b);
    return s.slice(1).map((x, i) => x - s[i]);
  };
  const gaps = [...gapsOf(categoriesOf(plot).categories.map((c) => c.at)), ...gapsOf(own.map((q) => q[across]))].filter(
    (g) => g > tolOne,
  );
  const tol = gaps.length ? SAME_BAR * Math.min(...gaps) : tolOne;
  let best: { id: string; d: number } | null = null;
  for (const q of own) {
    const d = Math.abs(q[across] - p[across]);
    if (d <= tol && (!best || d < best.d)) best = { id: q.id, d };
  }
  return best?.id ?? null;
}

/**
 * The panel's values. Bar plots: points by category, then series (in the card's order), then position across
 * the bars. Scatter: by series, in the order placed. Line: by series, along x.
 */
export function plotResult(panel: Panel): PlotResult | ErrorResult {
  const problem = plotProblem(panel);
  if (problem) return { error: problem };
  const plot = panel.plot;
  const rank = seriesRank(plot);
  if (plot.kind === 'bar') {
    const V = axisValue(plot, 'value')!;
    const orientation = orientationOf(plot);
    const across = orientation === 'vertical' ? 'x' : 'y';
    const { categories, of } = categoriesOf(plot);
    const points: PlotPointValue[] = plot.points
      .map((q) => ({ q, category: of.get(q.id) ?? 0 }))
      .sort((a, b) => a.category - b.category || rank(a.q.seriesId) - rank(b.q.seriesId) || a.q[across] - b.q[across])
      .map(({ q, category }) => ({ id: q.id, seriesId: q.seriesId, category, value: V(q), x: null, y: null }));
    return {
      tool: 'plot',
      kind: 'bar',
      orientation,
      categories,
      points,
      axisProblems: [],
      clashes: clashesOf(plot, of),
    };
  }
  const X = axisValue(plot, 'x')!;
  const Y = axisValue(plot, 'y')!;
  const points: PlotPointValue[] = plot.points
    .map((q, i) => ({ id: q.id, seriesId: q.seriesId, category: null, value: null, x: X(q), y: Y(q), i }))
    .sort((a, b) => rank(a.seriesId) - rank(b.seriesId) || (plot.kind === 'line' ? a.x - b.x : a.i - b.i))
    .map(({ i: _, ...p }) => p);
  return { tool: 'plot', kind: plot.kind, orientation: null, categories: [], points, axisProblems: [], clashes: [] };
}

// Series colors when none was picked from the figure (Okabe–Ito, readable on light and dark figures).
export const PALETTE = ['#0072b2', '#e69f00', '#009e73', '#d55e00', '#cc79a7', '#56b4e9', '#f0e442', '#000000'];

/** The color a series is drawn in: its picked color, else the palette's by its place in the list. */
export function seriesHex(plot: PlotSettings, seriesId: string): string {
  const i = plot.series.findIndex((s) => s.id === seriesId);
  const rgb = plot.series[i]?.rgb;
  if (rgb) return `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  return PALETTE[Math.max(0, i) % PALETTE.length];
}
