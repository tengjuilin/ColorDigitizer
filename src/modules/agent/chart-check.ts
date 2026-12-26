// Checks of a Plot or Polar panel for the agent (pure): what check_chart and the decision tools' check_panel
// report. Problems mean the values are wrong or missing; notes are worth a look. A misread tick label shows only
// on an axis with three ticks or more; two always lie on their line, so the prompt has the agent compare the
// calibration overlay with the printed ticks.

import { misfitTicks } from '@/core/imaging/axis.ts';
import { axesOf, axisProblem, axisValue, categoriesOf, clashesOf, plotAxisMisfit } from '@/modules/plot/plot-model.ts';
import { orderedSlices, polarRadialMisfit } from '@/modules/polar/polar-model.ts';
import { polarProblem, polarResult } from '@/modules/polar/polar-result.ts';
import type { Panel, PolarResult } from '@/shared/types/index.ts';
import { MISFIT } from './decide/ticks.ts';
import { round, roundValue } from './round.ts';

/** A Plot tick off the others' line by this share of the range is worth a look; past MISFIT it is a problem. */
export const TICK_NOTE = 0.01;

export interface ChartCheck {
  ok: boolean;
  problems: string[];
  notes: string[];
}

// Box-plot statistics by series name, in the order they must stand along the value axis.
const BOX_ORDER: [RegExp, number][] = [
  [/\b(min|minimum|lower whisker|whisker low)/i, 0],
  [/\b(q1|first quartile|lower quartile|25)/i, 1],
  [/\b(median|q2|50)/i, 2],
  [/\b(q3|third quartile|upper quartile|75)/i, 3],
  [/\b(max|maximum|upper whisker|whisker high)/i, 4],
];
const boxRank = (name: string) => BOX_ORDER.find(([re]) => re.test(name))?.[1] ?? null;

export function checkChart(panel: Panel): ChartCheck {
  if (panel.tool === 'plot') return checkPlot(panel);
  if (panel.tool === 'polar') return checkPolar(panel);
  return { ok: false, problems: ['Not a Plot or Polar panel.'], notes: [] };
}

function checkPlot(panel: Panel): ChartCheck {
  const plot = panel.plot;
  const problems: string[] = [];
  const notes: string[] = [];
  for (const key of axesOf(plot)) {
    const p = axisProblem(plot, key);
    if (p) problems.push(p);
    const misfit = plotAxisMisfit(plot, key);
    if (misfit && misfit.miss > TICK_NOTE)
      (misfit.miss > MISFIT ? problems : notes).push(
        `The ${key} axis ${misfitTicks(misfit, (i) => `at ${plot[key].points[i].value}`)} ${round(100 * misfit.miss, 1)}% of the range off the line through the others: check its value and the scale.`,
      );
  }
  if (!plot.series.length) problems.push('No series yet (add_series).');
  const empty = plot.series.filter((s) => !plot.points.some((q) => q.seriesId === s.id));
  if (empty.length) problems.push(`Series without points: ${empty.map((s) => s.name).join(', ')}.`);
  if (plot.kind === 'bar' && plot.points.length) {
    const { categories, of } = categoriesOf(plot);
    for (const c of clashesOf(plot, of)) {
      const s = plot.series.find((x) => x.id === c.seriesId)?.name ?? c.seriesId;
      problems.push(`Series "${s}" has ${c.count} points in axes group ${c.category + 1}; it should have one.`);
    }
    const short = plot.series.filter((s) => {
      const n = plot.points.filter((q) => q.seriesId === s.id).length;
      return n > 0 && n < categories.length;
    });
    if (short.length)
      notes.push(
        `${short.map((s) => `"${s.name}"`).join(', ')} ${short.length === 1 ? 'has' : 'have'} fewer points than the ${categories.length} axes groups (fine when a group has no such element).`,
      );
    const named = plot.categoryNames.filter(Boolean).length;
    if (named && named !== categories.length)
      notes.push(`${named} category names for ${categories.length} axes groups.`);
    // Box statistics must stand in order along the value axis in every group.
    const V = axisValue(plot, 'value');
    const ranked = plot.series.map((s) => ({ s, rank: boxRank(s.name) })).filter((x) => x.rank !== null);
    if (V && ranked.length >= 3)
      categories.forEach((cat, i) => {
        const vals = ranked
          .map(({ s, rank }) => {
            const q = plot.points.find((p) => p.seriesId === s.id && of.get(p.id) === i);
            return q ? { rank: rank!, v: V(q), name: s.name } : null;
          })
          .filter((x) => x !== null)
          .sort((a, b) => a.rank - b.rank);
        for (let k = 1; k < vals.length; k++)
          if (vals[k].v < vals[k - 1].v)
            problems.push(`${cat.name}: ${vals[k].name} (${roundValue(vals[k].v)}) is below ${vals[k - 1].name}.`);
      });
  }
  // Values far past the calibration ticks usually mean a wrong tick value or a point on the wrong element.
  for (const key of axesOf(plot)) {
    const V = axisValue(plot, key);
    if (!V) continue;
    const ticks = plot[key].points.map((k) => k.value);
    const lo = Math.min(...ticks);
    const hi = Math.max(...ticks);
    const span = hi - lo;
    const out = plot.points.filter((q) => {
      const v = V(q);
      return v < lo - 0.5 * span || v > hi + 0.5 * span;
    });
    if (out.length) notes.push(`${out.length} point(s) read far outside the ${key} ticks (${lo} to ${hi}).`);
    if (plot[key].scale === 'log10' && ticks.some((t) => t <= 0)) problems.push(`The log ${key} axis has a value ≤ 0.`);
  }
  return { ok: !problems.length, problems, notes };
}

function checkPolar(panel: Panel): ChartCheck {
  const polar = panel.polar;
  const problems: string[] = [];
  const notes: string[] = [];
  const p = polarProblem(panel);
  if (p) problems.push(p);
  if (polar.kind === 'pie') {
    const res = polarResult(panel);
    if (!res.error) {
      const r = res as PolarResult;
      const off = r.slices
        .map((s, i) => ({ i, name: s.name, d: s.printed === null ? 0 : s.percent - s.printed, s }))
        .filter((x) => Math.abs(x.d) > 2);
      for (const x of off)
        problems.push(
          `Slice ${x.i + 1} "${x.name}": measured ${round(x.s.percent, 2)}% but ${x.s.printed}% is printed (a missed or extra boundary, or names in the wrong order).`,
        );
      const printed = r.slices.map((s) => s.printed).filter((v) => v !== null) as number[];
      if (printed.length === r.slices.length) {
        const sum = printed.reduce((a, b) => a + b, 0);
        if (Math.abs(sum - 100) > 1.5) notes.push(`The printed percents add up to ${round(sum, 2)}, not 100.`);
      }
      const unnamed = orderedSlices(polar).filter((o) => !o.slice.name).length;
      if (unnamed) notes.push(`${unnamed} slice(s) have no name (name_slices).`);
      const tiny = r.slices.filter((s) => s.percent < 0.3).length;
      if (tiny) notes.push(`${tiny} slice(s) under 0.3%: check for a boundary's anti-aliasing or a label.`);
    }
  } else {
    const misfit = polarRadialMisfit(polar);
    if (misfit) notes.push(misfit);
    if (!polar.series.length) problems.push('No series yet (add_series).');
    if (!polar.points.length) problems.push('No points yet (add_points).');
  }
  return { ok: !problems.length, problems, notes };
}
