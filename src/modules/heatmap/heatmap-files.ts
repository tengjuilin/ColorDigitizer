// The Heatmap tool's tables (pure): what its CSVs and Copy table hold, and the files a heatmap panel adds to the
// project zip.

import { effectiveLabels } from '@/core/project/project.ts';
import type { ResultItem, ZipFile } from '@/core/project/project-zip.ts';
import type { HeatmapResult, Panel, PanelResult } from '@/shared/types/index.ts';
import { csvLine, csvText, formatNumber, type TextTable, tsvText } from '@/shared/utils/tables.ts';

// Matrix layout: first column row labels, header row column labels.
export function heatmapTable(panel: Panel, result: HeatmapResult): TextTable {
  const rowLabels = effectiveLabels(panel.grid.rowLabels, result.rows, 'R');
  const colLabels = effectiveLabels(panel.grid.colLabels, result.cols, 'C');
  return [
    ['row\\col', ...colLabels],
    ...result.cells.map((row, r) => [rowLabels[r], ...row.map((c) => formatNumber(c.value))]),
  ];
}

export const toWideCsv = (panel: Panel, result: HeatmapResult) => csvText(heatmapTable(panel, result));
export const toWideTsv = (panel: Panel, result: HeatmapResult) => tsvText(heatmapTable(panel, result));

// Tidy layout with diagnostics, one line per cell. `items` is [{panel, result}].
// status: ok, flagged, clamped (past an end of the bar), off-map (no
// value; reason gray, hue or far) or empty; bound: <= or >= when the
// value is only a bound (past a bar end, or an open end bin).
export function toLongCsv(items: ResultItem[]) {
  const lines = [
    csvLine(['panel', 'page', 'row', 'col', 'value', 'r', 'g', 'b', 'deltaE', 'flagged', 'status', 'bound', 'reason']),
  ];
  for (const { panel, result: res } of items) {
    if (res.error) continue;
    const result = res as HeatmapResult;
    const rowLabels = effectiveLabels(panel.grid.rowLabels, result.rows, 'R');
    const colLabels = effectiveLabels(panel.grid.colLabels, result.cols, 'C');
    result.cells.forEach((row, r) => {
      row.forEach((c, k) => {
        lines.push(
          csvLine([
            panel.name,
            panel.page,
            rowLabels[r],
            colLabels[k],
            formatNumber(c.value),
            // An empty cell (dot plot without a dot) has no color.
            ...(c.rgb ? c.rgb.map((x) => Math.round(x)) : ['', '', '']),
            Number.isFinite(c.deltaE) ? c.deltaE.toFixed(2) : '',
            c.flagged ? 1 : 0,
            c.status || (c.empty ? 'empty' : c.flagged ? 'flagged' : 'ok'),
            c.open === 'below' ? '<=' : c.open === 'above' ? '>=' : '',
            c.reason || '',
          ]),
        );
      });
    });
  }
  return lines.join('\n') + '\n';
}

// Heatmap data files for one panel: the matrix and the long format.
export function heatmapPanelFiles(panel: Panel, result: PanelResult | null | undefined, base: string): ZipFile[] {
  if (!result || result.error) return [];
  return [
    { path: `data/${base}.csv`, content: toWideCsv(panel, result as HeatmapResult) },
    { path: `data/${base}_long.csv`, content: toLongCsv([{ panel, result }]) },
  ];
}
