// The Map tool's tables (pure): the value matrix, the long CSV, the profiles, and the files a map panel adds to
// the project zip. Results come from extractMap (field.ts).

import type { ResultItem, ZipFile } from '@/core/project/project-zip.ts';
import type { MapField, MapResult, Panel, ProfileSample, ScaleUnit } from '@/shared/types/index.ts';
import {
  csvEscape,
  csvLine,
  csvText,
  formatNumber,
  safeFileName,
  type TextTable,
  tsvText,
} from '@/shared/utils/tables.ts';
import { FLAG_DELTA_E, FLAG_HIGH, FLAG_LOW, lengthPerPixel } from './field.ts';

/** Profile normalisation of a CSV: value / divisor (see profileDivisor). */
export interface ProfileNorm {
  mode: string;
  divisor: number;
}

// Column headers of a map: axis names, or pixel or scale-bar offsets (see mapCoord).
const mapAxisNames = (result: MapField) => [
  result.xName ?? (result.xAxis ? 'x' : 'x_px'),
  result.yName ?? (result.yAxis ? 'y' : 'y_px'),
];

// Matrix layout: header row of x at bin centres, first column y at bin centres,
// rows top to bottom as on the page.
export function mapMatrixTable(result: MapField): TextTable {
  const [xn, yn] = mapAxisNames(result);
  const table: TextTable = [[`${yn}\\${xn}`, ...result.xs.map((x) => formatNumber(x))]];
  for (let r = 0; r < result.rows; r++) {
    const row = [formatNumber(result.ys[r])];
    for (let c = 0; c < result.cols; c++) row.push(formatNumber(result.values[r * result.cols + c]));
    table.push(row);
  }
  return table;
}

export const mapMatrixCsv = (_panel: Panel, result: MapField) => csvText(mapMatrixTable(result));
export const mapMatrixTsv = (_panel: Panel, result: MapField) => tsvText(mapMatrixTable(result));

// Tidy layout with diagnostics, one line per bin. `items` is [{panel, result}].
export function mapLongCsv(items: ResultItem[]) {
  const [xn, yn] = items.length && !items[0].result.error ? mapAxisNames(items[0].result as MapField) : ['x', 'y'];
  const lines = [csvLine(['panel', 'page', 'row', 'col', xn, yn, 'value', 'deltaE', 'flagged', 'clipped'])];
  for (const { panel, result: res } of items) {
    if (res.error) continue;
    const result = res as MapField;
    const name = csvEscape(panel.name);
    for (let r = 0; r < result.rows; r++) {
      for (let c = 0; c < result.cols; c++) {
        const i = r * result.cols + c;
        const f = result.flags[i];
        const clip = f & FLAG_LOW ? 'low' : f & FLAG_HIGH ? 'high' : '';
        lines.push(
          [
            name,
            panel.page,
            r + 1,
            c + 1,
            formatNumber(result.xs[c]),
            formatNumber(result.ys[r]),
            formatNumber(result.values[i]),
            result.deltaE[i].toFixed(2),
            f & FLAG_DELTA_E ? 1 : 0,
            clip,
          ].join(','),
        );
      }
    }
  }
  return lines.join('\n') + '\n';
}

// One line per profile sample (from sampleProfile). With norm = {mode,
// divisor} ('max' | 'mean', see profileDivisor), a value_per_<mode> column
// follows the value. With a scale-bar unit, a d_<unit> column follows d_px.
// Samples outside the plot area are left out.
export function profileCsv(samples: ProfileSample[], norm: ProfileNorm | null = null, unit: ScaleUnit | null = null) {
  const head = [
    'd_px',
    ...(unit ? [`d_${unit}`] : []),
    'x',
    'y',
    'page_x',
    'page_y',
    'value',
    ...(norm ? [`value_per_${norm.mode}`] : []),
    'deltaE',
    'flagged',
    'clipped',
  ];
  const lines = [csvLine(head)];
  for (const s of samples) {
    if (s.outside) continue;
    const len = unit ? [formatNumber(s.len as number)] : [];
    const scaled = norm ? [formatNumber(s.value / norm.divisor)] : [];
    lines.push(
      [
        s.d.toFixed(2),
        ...len,
        formatNumber(s.x as number),
        formatNumber(s.y as number),
        s.px.toFixed(2),
        s.py.toFixed(2),
        formatNumber(s.value),
        ...scaled,
        s.deltaE.toFixed(2),
        s.flagged ? 1 : 0,
        s.clipped ? 1 : 0,
      ].join(','),
    );
  }
  return lines.join('\n') + '\n';
}

// Several profiles in one long table with a profile column: [{name,
// samples, norm}] (norm and unit as in profileCsv, the same for all).
export function profilesCsv(
  entries: { name: string; samples: ProfileSample[]; norm?: ProfileNorm | null }[],
  unit: ScaleUnit | null = null,
) {
  const lines = [`profile,${profileCsv([], entries[0]?.norm, unit).trim()}`];
  for (const { name, samples, norm } of entries) {
    for (const line of profileCsv(samples, norm, unit).trim().split('\n').slice(1))
      lines.push(`${csvEscape(name)},${line}`);
  }
  return lines.join('\n') + '\n';
}

// Map data files for one panel: the matrix, the long format and each profile.
export function mapPanelFiles(panel: Panel, result: MapResult | null | undefined, base: string) {
  if (!result) return [];
  const files: ZipFile[] = [];
  if (!result.error) {
    files.push({ path: `data/${base}_map.csv`, content: mapMatrixCsv(panel, result as MapField) });
    files.push({ path: `data/${base}_map_long.csv`, content: mapLongCsv([{ panel, result }]) });
  }
  const used = new Set();
  for (const l of panel.map.profiles) {
    const samples = result.profiles?.[l.id];
    if (!Array.isArray(samples)) continue;
    let name = safeFileName(l.name);
    while (used.has(name)) name += '_';
    used.add(name);
    files.push({
      path: `data/${base}_profile_${name}.csv`,
      content: profileCsv(samples, null, lengthPerPixel(panel.scale) ? panel.scale!.unit : null),
    });
  }
  return files;
}
