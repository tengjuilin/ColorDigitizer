// The chart tools' results as agent JSON (pure; api.ts toResultJson). `values` holds only numbers, as tuples per
// series (or per ring), so resultKeyHash covers the measured values. Names, colors and category names sit
// beside `values`, so renaming a series keeps a review valid (as heatmap labels do).

import { rgbToHex } from 'colormeris';
import { seriesHex } from '@/modules/plot/plot-model.ts';
import type { ErrorResult, Panel, PlotResult, PolarResult } from '@/shared/types/index.ts';
import { round, roundValue } from './round.ts';

// Rounded so a hash does not change with the last float digits of a recomputation.
const rv = (v: number | null) => (v === null || !Number.isFinite(v) ? null : roundValue(v));
// Percents and angles have a scale of their own, where 1e-6 is nothing.
const r6 = (v: number | null) => (v === null || !Number.isFinite(v) ? null : round(v, 6));

// Plot values per series: bar plots [category index, value], scatter and line [x, y].
export function plotResultJson(panel: Panel, res: PlotResult | ErrorResult) {
  if (res.error) return { panelId: panel.id, error: res.error };
  const r = res as PlotResult;
  const plot = panel.plot;
  const values: Record<string, (number | null)[][]> = {};
  for (const p of r.points)
    (values[p.seriesId] ??= []).push(r.kind === 'bar' ? [p.category, rv(p.value)] : [rv(p.x), rv(p.y)]);
  return {
    panelId: panel.id,
    tool: 'plot',
    kind: r.kind,
    orientation: r.orientation,
    columns: r.kind === 'bar' ? ['category', 'value'] : ['x', 'y'],
    series: plot.series.map((s) => ({ id: s.id, name: s.name, color: seriesHex(plot, s.id) })),
    categories: r.categories.map((c) => c.name),
    values,
    axisProblems: r.axisProblems,
  };
}

export function polarResultJson(panel: Panel, res: PolarResult | ErrorResult) {
  if (res.error) return { panelId: panel.id, error: res.error };
  const r = res as PolarResult;
  const values: Record<string, (number | null)[][]> = {};
  if (r.kind === 'pie')
    for (const s of r.slices) (values[s.ringId] ??= []).push([r6(s.percent), r6(s.sweep), rv(s.value)]);
  else for (const p of r.points) (values[p.seriesId] ??= []).push([r6(p.theta), rv(p.r)]);
  return {
    panelId: panel.id,
    tool: 'polar',
    kind: r.kind,
    columns: r.kind === 'pie' ? ['percent', 'sweep', 'value'] : ['theta', 'r'],
    angleUnit: panel.polar.angleUnit,
    series: panel.polar.series.map((s) => ({ id: s.id, name: s.name, color: rgbToHex(s.rgb) })),
    slices: r.slices.map((s) => ({
      id: s.id,
      ring: s.ringId,
      name: s.name,
      color: rgbToHex(s.rgb),
      printed: s.printed,
    })),
    spokes: panel.polar.spokes.map((s) => s.name),
    values,
    axisProblems: r.axisProblems,
  };
}

/** A chart result for the LLM: at most `max` value tuples per series (the rest counted), to keep tool results short. */
export function capValues<T>(json: T, max = 50): T {
  const values = (json as { values?: Record<string, unknown[]> }).values;
  if (!values) return json;
  const out: Record<string, unknown[]> = {};
  const cut: Record<string, number> = {};
  for (const [k, v] of Object.entries(values)) {
    out[k] = v.slice(0, max);
    if (v.length > max) cut[k] = v.length - max;
  }
  return Object.keys(cut).length ? { ...json, values: out, valuesCut: cut } : json;
}
