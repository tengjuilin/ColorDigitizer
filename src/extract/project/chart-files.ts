// The chart tools' tables (pure): what each Results card shows and what its CSVs hold, per chart kind, plus the
// files a plot or polar panel adds to the project zip. One TextTable feeds both Download CSV (csvText) and
// Copy table (tsvText), as for the other tools (project-files.ts).

import { rgbToHex } from 'colormeris';
import type { Panel, PlotResult, PolarResult } from '../../types/index.ts';
import { csvText, formatNumber, type TextTable, type ZipFile } from './project-files.ts';

const f = formatNumber;

function names(panel: Panel) {
  const series = new Map(panel.polar.series.map((s) => [s.id, s.name]));
  const spokes = new Map(panel.polar.spokes.map((s) => [s.id, s.name]));
  return {
    series: (id: string) => series.get(id) ?? id,
    spoke: (id: string | null) => (id ? (spokes.get(id) ?? '') : ''),
  };
}

const plotSeriesName = (panel: Panel) => {
  const m = new Map(panel.plot.series.map((s) => [s.id, s.name]));
  return (id: string) => m.get(id) ?? id;
};

/**
 * The Results table of a plot panel, one row per point. Bar plots: category, series, the point's number in
 * its category and series (in order across the bars), value. Scatter and line: series, x, y.
 */
export function plotTable(panel: Panel, r: PlotResult): TextTable {
  const series = plotSeriesName(panel);
  if (r.kind !== 'bar') return [['series', 'x', 'y'], ...r.points.map((p) => [series(p.seriesId), f(p.x), f(p.y)])];
  const counts = new Map<string, number>();
  return [
    ['category', 'series', 'i', 'value'],
    ...r.points.map((p) => {
      const key = `${p.category}|${p.seriesId}`;
      const i = (counts.get(key) ?? 0) + 1;
      counts.set(key, i);
      return [r.categories[p.category ?? 0]?.name ?? '', series(p.seriesId), i, f(p.value)];
    }),
  ];
}

/**
 * The wide CSV of a plot panel. Bar plots: one row per category and a column per series, or one per point
 * when a series has several in a category ("Dots 1", "Dots 2", … in order across the bars). Scatter and line:
 * x and y columns per series, side by side.
 */
export function plotWideTable(panel: Panel, r: PlotResult): TextTable {
  const series = panel.plot.series;
  if (r.kind !== 'bar') {
    const cols = series.map((s) => r.points.filter((p) => p.seriesId === s.id));
    const rows = Math.max(0, ...cols.map((c) => c.length));
    return [
      series.flatMap((s) => [`x_${s.name}`, `y_${s.name}`]),
      ...Array.from({ length: rows }, (_, i) => cols.flatMap((c) => (c[i] ? [f(c[i].x), f(c[i].y)] : ['', '']))),
    ];
  }
  // Per category and series, the values in result order (across the bars).
  const cell = r.categories.map((_, c) =>
    series.map((s) => r.points.filter((p) => p.category === c && p.seriesId === s.id).map((p) => f(p.value))),
  );
  const width = series.map((_, k) => Math.max(1, ...cell.map((row) => row[k].length)));
  return [
    [
      'category',
      ...series.flatMap((s, k) =>
        width[k] === 1 ? [s.name] : Array.from({ length: width[k] }, (_, i) => `${s.name} ${i + 1}`),
      ),
    ],
    ...r.categories.map((c, ci) => [
      c.name,
      ...series.flatMap((_, k) => Array.from({ length: width[k] }, (_, i) => cell[ci][k][i] ?? '')),
    ]),
  ];
}

/** The Results table of a polar panel: slices for a pie or donut, else one row per point (radar per spoke). */
export function polarTable(panel: Panel, r: PolarResult): TextTable {
  const n = names(panel);
  const unit = panel.polar.angleUnit;
  if (r.kind === 'pie') {
    const ringNo = new Map(panel.polar.rings.map((g, i) => [g.id, i + 1]));
    return [
      ['ring', 'slice', 'percent', 'value', `start_${unit}`, `end_${unit}`, 'color', 'printed'],
      ...r.slices.map((s) => [
        ringNo.get(s.ringId) ?? '',
        s.name,
        f(s.percent),
        f(s.value),
        f(s.startDeg),
        f(s.endDeg),
        rgbToHex(s.rgb),
        f(s.printed),
      ]),
    ];
  }
  if (r.kind === 'radar' || r.kind === 'rose')
    return [['spoke', 'series', 'value'], ...r.points.map((p) => [n.spoke(p.spokeId), n.series(p.seriesId), f(p.r)])];
  return [['series', `theta_${unit}`, 'r'], ...r.points.map((p) => [n.series(p.seriesId), f(p.theta), f(p.r)])];
}

/** Project zip files of a plot panel: data/<base>_plot.csv (wide) and _long.csv (one row per point). */
export function plotPanelFiles(panel: Panel, r: PlotResult, base: string): ZipFile[] {
  return [
    { path: `data/${base}_plot.csv`, content: csvText(plotWideTable(panel, r)) },
    { path: `data/${base}_long.csv`, content: csvText(plotTable(panel, r)) },
  ];
}

export function polarPanelFiles(panel: Panel, r: PolarResult, base: string): ZipFile[] {
  return [{ path: `data/${base}_polar.csv`, content: csvText(polarTable(panel, r)) }];
}
