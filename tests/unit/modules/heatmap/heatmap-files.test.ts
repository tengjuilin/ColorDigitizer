import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createPanel } from '@/core/project/project.ts';
import { toLongCsv, toWideCsv, toWideTsv } from '@/modules/heatmap/heatmap-files.ts';
import type { HeatmapResult } from '@/shared/types/index.ts';

test('the heatmap CSV and TSV have the same layout', () => {
  const panel = createPanel('e');
  panel.grid.rows = 2;
  panel.grid.cols = 2;
  panel.grid.colLabels = ['A, left', 'B'];
  const cell = (value: number) => ({ value, rgb: [1, 2, 3], deltaE: 0.5, flagged: false });
  const result = {
    rows: 2,
    cols: 2,
    cells: [
      [cell(1), cell(2)],
      [cell(3), cell(NaN)],
    ],
  } as unknown as HeatmapResult;
  assert.equal(toWideCsv(panel, result), 'row\\col,"A, left",B\nR1,1,2\nR2,3,\n');
  assert.equal(toWideTsv(panel, result), 'row\\col\tA, left\tB\nR1\t1\t2\nR2\t3\t');
});

test('the heatmap CSVs: the matrix, and one line per cell with its diagnostics', () => {
  const panel = createPanel('e');
  panel.grid.rows = 2;
  panel.grid.cols = 2;
  panel.grid.colLabels = ['A', 'B'];
  const cell = (value: number) => ({ value, rgb: [1, 2, 3], deltaE: 0.5, flagged: false });
  const result = {
    rows: 2,
    cols: 2,
    cells: [
      [cell(1), cell(2)],
      [cell(3), cell(4.5)],
    ],
  } as unknown as HeatmapResult;
  assert.equal(toWideCsv(panel, result), 'row\\col,A,B\nR1,1,2\nR2,3,4.5\n');
  const long = toLongCsv([{ panel, result }]).trim().split('\n');
  assert.equal(long.length, 5);
  assert.equal(long[0], 'panel,page,row,col,value,r,g,b,deltaE,flagged,status,bound,reason');
  assert.equal(long[4], 'e,1,R2,B,4.5,1,2,3,0.50,0,ok,,');
  // Off-map cells have no value and say why; bounds say which way.
  const off = { value: NaN, rgb: [128, 128, 128], deltaE: 7.2, flagged: true, status: 'off-map', reason: 'gray' };
  const low = {
    value: 0,
    rgb: [250, 250, 250],
    deltaE: 4,
    flagged: false,
    status: 'clamped',
    end: 'start',
    open: 'below',
  };
  const lines = toLongCsv([{ panel, result: { rows: 1, cols: 2, cells: [[off, low]] } as unknown as HeatmapResult }])
    .trim()
    .split('\n');
  assert.equal(lines[1], 'e,1,R1,A,,128,128,128,7.20,1,off-map,,gray');
  assert.equal(lines[2], 'e,1,R1,B,0,250,250,250,4.00,0,clamped,<=,');
});
