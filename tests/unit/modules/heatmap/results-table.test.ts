// @vitest-environment jsdom
// The heatmap results table: cells cloned from an alike cell read as cells built one by one, a fill that would
// change nothing keeps the cells, and the hover highlight finds its cell by position.
import assert from 'node:assert/strict';
import { rgbToHex } from 'colormeris';
import { beforeEach, test } from 'vitest';
import { createProject } from '@/core/project/project.ts';
import {
  boundPrefix,
  fillResultTable,
  highlightTableCell,
  luminance,
  OFF_MAP,
} from '@/modules/heatmap/results-table.ts';
import type { HeatmapCell, HeatmapResult, Panel, Rgb } from '@/shared/types/index.ts';
import { formatNumber } from '@/shared/utils/tables.ts';

let table: HTMLTableElement;
let panel: Panel;
beforeEach(() => {
  document.body.innerHTML = '<table></table>';
  table = document.querySelector('table')!;
  panel = createProject('heatmap').panels[0];
});

const cell = (rgb: Rgb, value: number, extra: Partial<HeatmapCell> = {}): HeatmapCell => ({
  rgb,
  t: 0,
  value,
  deltaE: 1.234,
  flagged: false,
  status: 'ok',
  ...extra,
});
const empty = (): HeatmapCell => ({ ...cell([0, 0, 0], NaN), rgb: null, status: 'empty', empty: true });
const RED: Rgb = [200, 30, 30];

/** Every kind of cell, with one color in many of them: some alike, some differing in one field only. */
function result(): HeatmapResult {
  const cells = [
    [cell(RED, 1), cell(RED, 1), cell(RED, 2), cell(RED, 2)],
    [cell(RED, 2, { flagged: true }), cell(RED, 2, { flagged: true }), cell(RED, 2, { deltaE: 9 }), empty()],
    [
      cell(RED, NaN, { status: 'off-map', reason: 'gray', flagged: true }),
      cell(RED, NaN, { status: 'off-map', reason: 'gray', flagged: true }),
      cell(RED, NaN, { status: 'off-map', reason: 'hue', flagged: true }),
      cell([200.2, 30, 30], NaN, { status: 'off-map', flagged: true }),
    ],
    [
      cell(RED, 2, { status: 'clamped', end: 'start', open: 'below' }),
      cell(RED, 2, { status: 'clamped', end: 'start', open: 'below' }),
      cell(RED, 2, { open: 'above' }),
      cell([240, 240, 90], 123456.789),
    ],
  ];
  return { rows: 4, cols: 4, cells } as unknown as HeatmapResult;
}

/** What each td must hold, from its own cell alone. */
function expected(res: HeatmapResult, rowLabels: string[], colLabels: string[]) {
  return res.cells.flatMap((row, r) =>
    row.map((c, k) => {
      const labels = `${rowLabels[r]} / ${colLabels[k]}`;
      const base = { r: String(r), c: String(k) };
      if (c.empty) return { ...base, text: '–', title: `${labels}\nno dot (blank)`, bg: '', fg: '', cls: null };
      const probe = document.createElement('td');
      probe.style.background = rgbToHex(c.rgb!);
      probe.style.color = luminance(c.rgb!) > 0.45 ? '#111' : '#fff';
      const off = c.status === 'off-map';
      const past = c.status === 'clamped' ? " (past the colorbar's end)" : c.open ? ' (open end bin)' : '';
      return {
        ...base,
        text: off ? '–' : boundPrefix(c) + Number(c.value.toPrecision(4)),
        title: `${labels}\n${off ? `no value: ${OFF_MAP[c.reason!] || 'not on the colorbar'}` : `value ${boundPrefix(c)}${formatNumber(c.value)}${past}`}\nΔE ${c.deltaE.toFixed(2)}`,
        bg: probe.style.background,
        fg: probe.style.color,
        cls: c.flagged ? 'flagged' : null,
      };
    }),
  );
}
const read = () =>
  [...table.querySelectorAll<HTMLElement>('td')].map((td) => ({
    r: td.dataset.r,
    c: td.dataset.c,
    text: td.textContent,
    title: td.title,
    bg: td.style.background,
    fg: td.style.color,
    cls: td.getAttribute('class'),
  }));

const DEFAULT_LABELS = [
  ['R1', 'R2', 'R3', 'R4'],
  ['C1', 'C2', 'C3', 'C4'],
] as const;

test('every cell reads as its own values, also when an alike cell came before it', () => {
  const res = result();
  panel.grid.rowLabels = ['a <b>', '', 'c'];
  fillResultTable(table, panel, res);
  assert.deepEqual(read(), expected(res, ['a <b>', 'R2', 'c', 'R4'], [...DEFAULT_LABELS[1]]));
  assert.deepEqual(
    [...table.querySelectorAll('tbody th')].map((h) => h.textContent),
    ['a <b>', 'R2', 'c', 'R4'],
  );
});

test('the same result and labels keep the cells, without the traces of the highlight', () => {
  const res = result();
  fillResultTable(table, panel, res);
  const first = table.querySelector('td')!;
  highlightTableCell(table, { row: 1, col: 0 }); // flagged
  highlightTableCell(table, { row: 0, col: 0 });
  // As after an undo: another panel object with equal labels.
  fillResultTable(table, structuredClone(panel), res);
  assert.equal(table.querySelector('td'), first);
  assert.deepEqual(read(), expected(res, [...DEFAULT_LABELS[0]], [...DEFAULT_LABELS[1]]));
  // New labels, or another result, or an error in between fill it again.
  panel.grid.colLabels = ['x'];
  fillResultTable(table, panel, res);
  const second = table.querySelector('td')!;
  assert.notEqual(second, first);
  assert.match(second.title, /^R1 \/ x\n/);
  fillResultTable(table, panel, result());
  assert.notEqual(table.querySelector('td'), second);
  fillResultTable(table, panel, { error: 'Place the grid corners.' });
  assert.equal(table.childNodes.length, 0);
  fillResultTable(table, panel, res);
  assert.equal(table.querySelectorAll('td').length, 16);
});

test('a fill still drops a text selection inside the table', () => {
  const res = result();
  fillResultTable(table, panel, res);
  const first = table.querySelector('td')!;
  const range = document.createRange();
  range.selectNodeContents(first);
  document.getSelection()!.addRange(range);
  fillResultTable(table, panel, res);
  assert.notEqual(table.querySelector('td'), first);
});

test('the highlight moves by position and ignores cells the table does not have', () => {
  highlightTableCell(null, { row: 0, col: 0 });
  highlightTableCell(table, { row: 0, col: 0 }); // not filled yet
  fillResultTable(table, panel, result());
  const hl = () => [...table.querySelectorAll<HTMLElement>('.hl')].map((td) => [td.dataset.r, td.dataset.c]);
  highlightTableCell(table, { row: 3, col: 2 });
  assert.deepEqual(hl(), [['3', '2']]);
  highlightTableCell(table, { row: 1, col: 1 });
  assert.deepEqual(hl(), [['1', '1']]);
  assert.equal(table.querySelector('.hl')!.className, 'flagged hl');
  highlightTableCell(table, { row: 9, col: 9 });
  assert.deepEqual(hl(), []);
  highlightTableCell(table, { row: 0, col: 0 });
  highlightTableCell(table, null);
  assert.deepEqual(hl(), []);
});
