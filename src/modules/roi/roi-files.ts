// The ROI tool's tables (pure): the box × region table of one measurement, and the long CSV with every measurement.

import { boxLabel } from '@/core/project/project.ts';
import type { ResultItem } from '@/core/project/project-zip.ts';
import type { Panel, RoiResult, RoiStats } from '@/shared/types/index.ts';
import { csvLine, csvText, formatNumber, type TextTable, tsvText } from '@/shared/utils/tables.ts';
import { metricValue, roiTableModel } from './quantify.ts';

// The ROI Results table's names of the measurements (its top-left cell).
export const ROI_METRIC_NAMES: Record<keyof RoiStats, string> = {
  sum: 'Total signal',
  mean: 'Mean over region',
  max: 'Max',
  meanSignal: 'Mean over signal pixels',
  signalPx: 'Signal area (px)',
  areaPx: 'Region area (px)',
  flaggedPx: 'Flagged area (px)',
  sumArea: 'Total signal × area',
  signalArea: 'Signal area',
  area: 'Region area',
};

// The ROI Results table: one measurement, one row per box (or "Image"), one column per region; a region
// with no copy in a box (or a scaled measurement without a scale bar) leaves its cell empty.
export function roiTable(panel: Panel, result: RoiResult, metric: keyof RoiStats): TextTable {
  const model = roiTableModel(panel, result);
  const table: TextTable = [[ROI_METRIC_NAMES[metric], ...model.rois.map((r) => r.name)]];
  for (const row of model.rows)
    table.push([
      row.label,
      ...model.rois.map((roi) => {
        const r = row.cells.get(roi.id);
        const v = r ? metricValue(r.stats, metric) : null;
        return v === null ? '' : formatNumber(v);
      }),
    ]);
  return table;
}

export const roiWideCsv = (panel: Panel, result: RoiResult, metric: keyof RoiStats) =>
  csvText(roiTable(panel, result, metric));
export const roiWideTsv = (panel: Panel, result: RoiResult, metric: keyof RoiStats) =>
  tsvText(roiTable(panel, result, metric));

// Region statistics, one line per region copy. `items` is [{panel, result}]
// with results from quantifyPanel.
export function roiCsv(items: ResultItem[]) {
  const unit = (items.find((it) => (it.result as RoiResult).unit)?.result as RoiResult | undefined)?.unit;
  const head = [
    'panel',
    'page',
    'box',
    'row',
    'col',
    'roi',
    'shape',
    'area_px',
    'signal_px',
    'flagged_px',
    'sum',
    'mean',
    'mean_signal',
    'max',
  ];
  if (unit) head.push(`area_${unit}2`, `signal_area_${unit}2`, 'sum_x_area');
  const lines = [csvLine(head)];
  for (const { panel, result: res } of items) {
    if (res.error) continue;
    const result = res as RoiResult;
    for (const r of result.rows) {
      const s = r.stats;
      const inBox = r.row !== null;
      const line = [
        panel.name,
        panel.page,
        inBox ? boxLabel(panel.grid, r.row as number, r.col as number) : '',
        inBox ? (r.row as number) + 1 : '',
        inBox ? (r.col as number) + 1 : '',
        r.roi.name,
        r.roi.shape,
        s.areaPx,
        s.signalPx,
        s.flaggedPx,
        formatNumber(s.sum),
        formatNumber(s.mean),
        formatNumber(s.meanSignal),
        formatNumber(s.max),
      ];
      if (unit)
        line.push(
          ...(s.area !== undefined
            ? [formatNumber(s.area), formatNumber(s.signalArea), formatNumber(s.sumArea)]
            : ['', '', '']),
        );
      lines.push(csvLine(line));
    }
  }
  return lines.join('\n') + '\n';
}
