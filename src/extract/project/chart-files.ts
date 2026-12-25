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

/**
 * The Results table of a polar panel: slices for a pie or donut (in row order, with a ring column only for nested
 * rings), else one row per point (radar per spoke).
 */
export function polarTable(panel: Panel, r: PolarResult): TextTable {
  const n = names(panel);
  const unit = panel.polar.angleUnit;
  if (r.kind === 'pie') {
    // A ring column only when there is more than one ring; slice is the row number within its ring.
    const rings = panel.polar.rings;
    const ringNo = new Map(rings.map((g, i) => [g.id, i + 1]));
    const many = rings.length > 1;
    const row = new Map<string, number>();
    return [
      [...(many ? ['ring'] : []), 'slice', 'name', 'percent', `sweep_${unit}`, 'value', 'color'],
      ...r.slices.map((s) => {
        const n = (row.get(s.ringId) ?? 0) + 1;
        row.set(s.ringId, n);
        return [
          ...(many ? [ringNo.get(s.ringId) ?? ''] : []),
          n,
          s.name,
          f(s.percent),
          f(s.sweep),
          f(s.value),
          rgbToHex(s.rgb),
        ];
      }),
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
