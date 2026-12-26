// The Polar tool's tables (pure): what its Results card shows and its CSVs hold, per chart kind, and the files a
// polar panel adds to the project zip. One TextTable feeds both Download CSV (csvText) and Copy table (tsvText).

import { rgbToHex } from 'colormeris';
import type { ZipFile } from '@/core/project/project-zip.ts';
import type { Panel, PolarResult } from '@/shared/types/index.ts';
import { csvText, formatNumber, type TextTable } from '@/shared/utils/tables.ts';

const f = formatNumber;

function names(panel: Panel) {
  const series = new Map(panel.polar.series.map((s) => [s.id, s.name]));
  const spokes = new Map(panel.polar.spokes.map((s) => [s.id, s.name]));
  return {
    series: (id: string) => series.get(id) ?? id,
    spoke: (id: string | null) => (id ? (spokes.get(id) ?? '') : ''),
  };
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

/** Project zip files of a polar panel: data/<base>_polar.csv. */
export function polarPanelFiles(panel: Panel, r: PolarResult, base: string): ZipFile[] {
  return [{ path: `data/${base}_polar.csv`, content: csvText(polarTable(panel, r)) }];
}
