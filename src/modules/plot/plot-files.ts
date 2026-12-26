// The Plot tool's tables (pure): what its Results card shows and its CSVs hold, per chart kind, and the files a
// plot panel adds to the project zip. One TextTable feeds both Download CSV (csvText) and Copy table (tsvText).

import type { ZipFile } from '@/core/project/project-zip.ts';
import type { Panel, PlotResult } from '@/shared/types/index.ts';
import { csvText, formatNumber, type TextTable } from '@/shared/utils/tables.ts';

const f = formatNumber;

const plotSeriesName = (panel: Panel) => {
  const m = new Map(panel.plot.series.map((s) => [s.id, s.name]));
  return (id: string) => m.get(id) ?? id;
};

/**
 * The Results table of a plot panel, one row per point. Bar plots: category, series, value (a series has one
 * point per category; a clash shows as two rows). Scatter and line: series, x, y.
 */
export function plotTable(panel: Panel, r: PlotResult): TextTable {
  const series = plotSeriesName(panel);
  if (r.kind !== 'bar') return [['series', 'x', 'y'], ...r.points.map((p) => [series(p.seriesId), f(p.x), f(p.y)])];
  return [
    ['category', 'series', 'value'],
    ...r.points.map((p) => [r.categories[p.category ?? 0]?.name ?? '', series(p.seriesId), f(p.value)]),
  ];
}

/**
 * The wide CSV of a plot panel. Bar plots: one row per category and a column per series; a cell is empty when
 * the series has no point there or more than one (a clash, named in the Results card). Scatter and line: x and
 * y columns per series, side by side.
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
  const cell = (c: number, id: string) => {
    const at = r.points.filter((p) => p.category === c && p.seriesId === id);
    return at.length === 1 ? f(at[0].value) : '';
  };
  return [
    ['category', ...series.map((s) => s.name)],
    ...r.categories.map((c, ci) => [c.name, ...series.map((s) => cell(ci, s.id))]),
  ];
}

/** Project zip files of a plot panel: data/<base>_plot.csv (wide) and _long.csv (one row per point). */
export function plotPanelFiles(panel: Panel, r: PlotResult, base: string): ZipFile[] {
  return [
    { path: `data/${base}_plot.csv`, content: csvText(plotWideTable(panel, r)) },
    { path: `data/${base}_long.csv`, content: csvText(plotTable(panel, r)) },
  ];
}
