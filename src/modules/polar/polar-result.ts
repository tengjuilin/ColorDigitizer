// Polar tool, results (pure): what a polar panel still needs, and its values from the stored geometry through the
// angle and radial calibration. Pies give each slice's share of its ring (and a value from the ring's total);
// polar scatter plots give each point's angle and radius. Other kinds give no values yet. Reads no pixels.

import { TAU } from '@/core/imaging/polar/angles.ts';
import type { ErrorResult, Panel, PolarPointValue, PolarResult, PolarSliceValue } from '@/shared/types/index.ts';
import {
  orderedSlices,
  polarAngleCal,
  polarRadialMisfit,
  polarRadialProblem,
  polarRadialValue,
} from './polar-model.ts';

export function polarProblem(panel: Panel): string | null {
  const polar = panel.polar;
  if (!polar.center) return 'Place the center.';
  if (polar.kind === 'pie' && !polar.slices.length) return 'Detect slices or add boundaries.';
  if (polar.kind === 'polar-scatter') {
    const radial = polarRadialProblem(polar);
    if (radial) return radial;
    const cal = polarAngleCal(polar);
    if ('problem' in cal) return cal.problem;
  }
  return null;
}

function pieSlices(panel: Panel): PolarSliceValue[] {
  const polar = panel.polar;
  const rings = new Map(polar.rings.map((g) => [g.id, g]));
  const unit = polar.angleUnit === 'deg' ? 360 / TAU : 1;
  return orderedSlices(polar).map(({ slice: s, name }) => {
    const turn = s.a1 - s.a0;
    const percent = (turn / TAU) * 100;
    const total = rings.get(s.ringId)?.total;
    return {
      id: s.id,
      ringId: s.ringId,
      name,
      percent,
      sweep: turn * unit,
      value: typeof total === 'number' ? (percent * total) / 100 : null,
      rgb: s.rgb,
      printed: s.printed,
    };
  });
}

// Points by series (the card's order; unknown series last), then in the order placed.
function scatterPoints(panel: Panel): PolarPointValue[] {
  const polar = panel.polar;
  const cal = polarAngleCal(polar);
  const R = polarRadialValue(polar);
  const c = polar.center;
  if ('problem' in cal || !R || !c) return [];
  const rank = new Map(polar.series.map((s, i) => [s.id, i]));
  const rankOf = (id: string) => rank.get(id) ?? polar.series.length;
  return polar.points
    .map((q, i) => ({ q, i }))
    .sort((a, b) => rankOf(a.q.seriesId) - rankOf(b.q.seriesId) || a.i - b.i)
    .map(({ q }) => ({
      id: q.id,
      seriesId: q.seriesId,
      spokeId: null,
      theta: cal.valueAt(Math.atan2(q.y - c.y, q.x - c.x)),
      r: R(Math.hypot(q.x - c.x, q.y - c.y)),
    }));
}

export function polarResult(panel: Panel): PolarResult | ErrorResult {
  const problem = polarProblem(panel);
  if (problem) return { error: problem };
  const kind = panel.polar.kind;
  const base: PolarResult = { tool: 'polar', kind, slices: [], points: [], axisProblems: [] };
  if (kind === 'pie') return { ...base, slices: pieSlices(panel) };
  if (kind === 'polar-scatter') {
    const misfit = polarRadialMisfit(panel.polar);
    return { ...base, points: scatterPoints(panel), axisProblems: misfit ? [misfit] : [] };
  }
  return base;
}
