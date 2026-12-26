// Plot tool, edits (pure): every change the Plot tool makes to panel.plot, as functions on PlotSettings, so the
// tool's clicks, the cards and the agent API (agent/api.ts) make the same change the same way. Each one mutates
// the settings it is given; callers run it inside ws.commit. Snapping (pixels) stays with the callers.

import { newChartId } from '@/core/project/chart-project.ts';
import { createAxisTick } from '@/core/project/project.ts';
import type { ChartAxisScale, PlotKind, PlotSeries, PlotSettings, Point, Rgb } from '@/shared/types/index.ts';
import { nextName } from '@/shared/utils/edit-math.ts';
import { AXIS_DEFAULTS, type PlotAxisKey, sameGroupPoint, setDefaultValue, settleAxisDefaults } from './plot-model.ts';

/** The name a new series gets: "Legend group n", the first n not taken. */
export const newSeriesName = (plot: PlotSettings) =>
  nextName(
    'Legend group',
    plot.series.map((s) => s.name),
  );

export function setPlotKind(plot: PlotSettings, kind: PlotKind): void {
  plot.kind = kind;
}

/**
 * Adds a calibration point to an axis. `restart` (the first click of a mode) empties an axis that has both
 * points already. Without a value the point gets 0 (first) or 1 (second), and two untouched defaults are put
 * low end first (settleAxisDefaults). Returns the new tick's id.
 */
export function addAxisPoint(
  plot: PlotSettings,
  key: PlotAxisKey,
  at: Point,
  opts: { value?: number; restart?: boolean } = {},
): string {
  const axis = plot[key];
  if (opts.restart && axis.points.length >= 2) axis.points = [];
  const tick = createAxisTick(at);
  if (opts.value === undefined) setDefaultValue(tick, AXIS_DEFAULTS[Math.min(axis.points.length, 1)]);
  else tick.value = opts.value;
  axis.points.push(tick);
  if (opts.value === undefined) settleAxisDefaults(axis);
  return tick.id;
}

/** Replaces an axis' calibration points (both at once, with their values) and optionally its scale. */
export function setAxisPoints(
  plot: PlotSettings,
  key: PlotAxisKey,
  points: { at: Point; value: number }[],
  scale?: ChartAxisScale,
): void {
  plot[key].points = points.map((p) => createAxisTick(p.at, p.value));
  if (scale) plot[key].scale = scale;
}

export function setAxisScale(plot: PlotSettings, key: PlotAxisKey, scale: ChartAxisScale): void {
  plot[key].scale = scale;
}

/** Adds a series and returns it. */
export function addSeries(plot: PlotSettings, opts: { name?: string; rgb?: Rgb | null } = {}): PlotSeries {
  const s: PlotSeries = { id: newChartId('s'), name: opts.name || newSeriesName(plot), rgb: opts.rgb ?? null };
  plot.series.push(s);
  return s;
}

export function renameSeries(plot: PlotSettings, id: string, name: string): boolean {
  const s = plot.series.find((x) => x.id === id);
  if (s) s.name = name;
  return !!s;
}

export function setSeriesColor(plot: PlotSettings, id: string, rgb: Rgb | null): boolean {
  const s = plot.series.find((x) => x.id === id);
  if (s) s.rgb = rgb;
  return !!s;
}

/** Deletes a series with its points. */
export function removeSeries(plot: PlotSettings, id: string): void {
  plot.series = plot.series.filter((s) => s.id !== id);
  plot.points = plot.points.filter((q) => q.seriesId !== id);
}

/**
 * Adds a point to a series. A bar plot's series has one point per axes group: a point on a group the series
 * already has moves that point (sameGroupPoint; `tolOne` is its tolerance while there is no spacing yet).
 * Returns the point's id and whether an existing point moved.
 */
export function addPoint(
  plot: PlotSettings,
  seriesId: string,
  p: Point,
  tolOne: number,
): { id: string; moved: boolean } {
  const same = sameGroupPoint(plot, seriesId, p, tolOne);
  const q = same ? plot.points.find((x) => x.id === same) : undefined;
  if (q) {
    q.x = p.x;
    q.y = p.y;
    return { id: q.id, moved: true };
  }
  const id = newChartId('e');
  plot.points.push({ id, seriesId, x: p.x, y: p.y });
  return { id, moved: false };
}

export function movePoint(plot: PlotSettings, id: string, p: Point): boolean {
  const q = plot.points.find((x) => x.id === id);
  if (q) Object.assign(q, { x: p.x, y: p.y });
  return !!q;
}

/** Deletes points by id; returns how many went. */
export function removePoints(plot: PlotSettings, ids: readonly string[]): number {
  const n = plot.points.length;
  const drop = new Set(ids);
  plot.points = plot.points.filter((q) => !drop.has(q.id));
  return n - plot.points.length;
}

/** The typed category count (null: from the points). */
export function setCategoryCount(plot: PlotSettings, count: number | null): void {
  plot.categoryCount = count === null || count < 1 ? null : Math.round(count);
}

/** Names categories in axis order: all of them (`names`), or one (`index`). */
export function setCategoryNames(plot: PlotSettings, names: readonly string[]): void {
  plot.categoryNames = [...names];
}
export function setCategoryName(plot: PlotSettings, index: number, name: string): void {
  while (plot.categoryNames.length <= index) plot.categoryNames.push('');
  plot.categoryNames[index] = name;
}
