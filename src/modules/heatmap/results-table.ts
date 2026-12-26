import { rgbToHex } from 'colormeris';
import { effectiveLabels } from '@/core/project/project.ts';
import type { Cell, HeatmapCell, HeatmapResult, Panel, Rgb } from '@/shared/types/index.ts';
import { joinSummary, pct } from '@/shared/utils/results-summary.ts';
import { formatNumber } from '@/shared/utils/tables.ts';

// The heatmap Results card's table, built with the DOM (up to 1000 × 1000 cells, with a hover highlight
// that adds a class to one td), so the React card hosts it through a ref instead of rendering it. Also the
// cell texts the table and the readout share.

/** Why an off-map cell has no value. */
export const OFF_MAP: Record<string, string> = {
  gray: 'gray, not on the colorbar',
  hue: 'a hue not on the colorbar',
  far: 'far from every colorbar color',
};

/** The sign of a bound: "≤" / "≥" for an open end bin. */
export const boundPrefix = (c: HeatmapCell) => (c.open === 'below' ? '≤' : c.open === 'above' ? '≥' : '');

export function luminance([r, g, b]: Rgb) {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** The one-line summary under the card title, for a result without an error. */
export function heatmapSummary(res: HeatmapResult, maxDeltaE: number): string {
  // A loop, not Math.min(...values): spreading a large grid overflows the call stack.
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  // Counted from the cells' own mark, which the table, the overlay and the CSV show: `counts` puts a flagged cell
  // past the bar's end under clamped only.
  let flagged = 0;
  for (const row of res.cells)
    for (const { value, flagged: marked } of row) {
      if (marked) flagged++;
      if (Number.isFinite(value)) {
        lo = Math.min(lo, value);
        hi = Math.max(hi, value);
      }
    }
  const n = res.counts;
  return joinSummary([
    `${res.rows} × ${res.cols} cells`,
    lo <= hi && `range ${formatNumber(lo)} – ${formatNumber(hi)}`,
    res.bins ? `binned colorbar (${res.bins.length} bins), bin middles` : false,
    n.empty > 0 && `${n.empty} without a dot (blank)`,
    n.offMap > 0 && `${n.offMap} not on the colorbar (blank)`,
    n.open > 0 && `${n.open} bounds (≤ / ≥)`,
    flagged > 0 && `${flagged} flagged (${pct(flagged, res.rows * res.cols)}, ΔE > ${maxDeltaE} or off the colorbar)`,
  ]);
}

function th(text: string, rowhead = false) {
  const el = document.createElement('th');
  el.textContent = text;
  if (rowhead) el.className = 'rowhead';
  return el;
}

/** What the table holds now: the values and labels it was filled with, and the cell with `hl`. */
interface Filled {
  res: HeatmapResult;
  rowLabels: string[];
  colLabels: string[];
  /** Cells whose class the hover highlight changed since the fill. */
  touched: Set<HTMLElement>;
  hl: HTMLElement | null;
}
const filled = new WeakMap<HTMLElement, Filled>();

const sameLabels = (a: string[], b: string[]) => a.length === b.length && a.every((l, i) => l === b[i]);

// Whether the user's text selection reaches into the table. A fill has always dropped it, so it is no fill to skip.
function holdsSelection(table: HTMLElement) {
  const sel = document.getSelection();
  return !!sel?.rangeCount && sel.getRangeAt(0).intersectsNode(table);
}

// The color, text and title of one cell; everything but its place in the grid, which `fillResultTable` adds.
interface CellLook {
  cell: HeatmapCell;
  td: HTMLElement;
  /** The title without its first line, the cell's labels. */
  about: string;
}

// Both cells have a color; its hex string rounds, and the text's contrast is judged on the exact one.
const sameLook = (a: HeatmapCell, b: HeatmapCell) =>
  a.rgb!.every((v, i) => v === b.rgb![i]) &&
  Object.is(a.value, b.value) &&
  Object.is(a.deltaE, b.deltaE) &&
  a.status === b.status &&
  a.open === b.open &&
  a.reason === b.reason &&
  a.flagged === b.flagged;

function aboutCell(c: HeatmapCell) {
  const deltaE = `\nΔE ${c.deltaE.toFixed(2)}`;
  if (c.status === 'off-map') return `\nno value: ${OFF_MAP[c.reason!] || 'not on the colorbar'}${deltaE}`;
  const past = c.status === 'clamped' ? " (past the colorbar's end)" : c.open ? ' (open end bin)' : '';
  return `\nvalue ${boundPrefix(c)}${formatNumber(c.value)}${past}${deltaE}`;
}

/** Fill `table` with the values of `res` (or empty it for an error). */
export function fillResultTable(table: HTMLElement, panel: Panel, res: HeatmapResult | { error: string }) {
  if (!('cells' in res)) {
    filled.delete(table);
    table.replaceChildren();
    return;
  }
  const result = res;
  const rowLabels = effectiveLabels(panel.grid.rowLabels, result.rows, 'R');
  const colLabels = effectiveLabels(panel.grid.colLabels, result.cols, 'C');
  // Undoing a change that is not in the values (a name, a review) gives a new panel but the cached result: the
  // table would come out the same. Only the highlight's traces have to go, as they do in a new table.
  const now = filled.get(table);
  if (
    now?.res === result &&
    sameLabels(now.rowLabels, rowLabels) &&
    sameLabels(now.colLabels, colLabels) &&
    !holdsSelection(table)
  ) {
    for (const td of now.touched) {
      td.classList.remove('hl');
      if (!td.classList.length) td.removeAttribute('class');
    }
    now.touched.clear();
    now.hl = null;
    return;
  }
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  hr.append(th('', true), ...colLabels.map((l) => th(l)));
  thead.append(hr);
  const tbody = document.createElement('tbody');
  // Heatmaps repeat colors a lot, and cells of one color read alike: cloning the first such cell copies its parsed
  // style and saves formatting the numbers again. setAttribute, as dataset costs twice as much.
  const looks = new Map<string, CellLook>();
  result.cells.forEach((row, r) => {
    const tr = document.createElement('tr');
    tr.append(th(rowLabels[r], true));
    const rowIndex = String(r);
    row.forEach((c, k) => {
      const labels = `${rowLabels[r]} / ${colLabels[k]}`;
      if (c.empty) {
        const td = document.createElement('td');
        td.setAttribute('data-r', rowIndex);
        td.setAttribute('data-c', String(k));
        td.textContent = '–';
        td.title = `${labels}\nno dot (blank)`;
        tr.append(td);
        return;
      }
      const color = rgbToHex(c.rgb!);
      const look = looks.get(color);
      if (look && sameLook(look.cell, c)) {
        const td = look.td.cloneNode(true) as HTMLElement;
        td.setAttribute('data-r', rowIndex);
        td.setAttribute('data-c', String(k));
        td.title = labels + look.about;
        tr.append(td);
        return;
      }
      const about = aboutCell(c);
      const td = document.createElement('td');
      td.setAttribute('data-r', rowIndex);
      td.setAttribute('data-c', String(k));
      td.textContent = c.status === 'off-map' ? '–' : boundPrefix(c) + Number(c.value.toPrecision(4)).toString();
      td.style.background = color;
      td.style.color = luminance(c.rgb!) > 0.45 ? '#111' : '#fff';
      td.title = labels + about;
      if (c.flagged) td.classList.add('flagged');
      looks.set(color, { cell: c, td, about });
      tr.append(td);
    });
    tbody.append(tr);
  });
  table.replaceChildren(thead, tbody);
  filled.set(table, { res: result, rowLabels, colLabels, touched: new Set(), hl: null });
}

/** Mark one cell of the table (the one hovered on the image) with `hl`. */
export function highlightTableCell(table: HTMLElement | null, cell: Cell | null) {
  // By position, not by a selector: a search through a large table on every pointer move took most of the move.
  const now = table && filled.get(table);
  if (!now) return;
  now.hl?.classList.remove('hl');
  // The first cell of a row is its label.
  now.hl = cell ? ((table as HTMLTableElement).tBodies[0].rows[cell.row]?.cells[cell.col + 1] ?? null) : null;
  if (!now.hl) return;
  now.hl.classList.add('hl');
  now.touched.add(now.hl);
}
