import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { PlotResult, PolarResult } from '../../types/index.ts';
import { plotPanelFiles, plotTable, plotWideTable, polarTable } from './chart-files.ts';
import { createPanel } from './project.ts';

// Two series: A with two points in PBS (a clash), B with a bar top in PBS and in LNP.
function barPanel() {
  const panel = createPanel('Fig 1', 1, 'plot');
  panel.plot.series.push({ id: 'sa', name: 'A', rgb: null }, { id: 'sb', name: 'B', rgb: [255, 0, 0] });
  const pt = (id: string, seriesId: string, category: number, value: number) => ({
    id,
    seriesId,
    category,
    value,
    x: null,
    y: null,
  });
  const result: PlotResult = {
    tool: 'plot',
    kind: 'bar',
    orientation: 'vertical',
    categories: [
      { name: 'PBS', at: 100 },
      { name: 'LNP', at: 200 },
    ],
    points: [pt('d1', 'sa', 0, 9), pt('d2', 'sa', 0, 11), pt('e2', 'sb', 0, 20), pt('e3', 'sb', 1, 30)],
    axisProblems: [],
    clashes: [{ seriesId: 'sa', category: 0, count: 2 }],
  };
  return { panel, result };
}

test('bar long table: one row per point, clashes included', () => {
  const { panel, result } = barPanel();
  assert.deepEqual(plotTable(panel, result), [
    ['category', 'series', 'value'],
    ['PBS', 'A', '9'],
    ['PBS', 'A', '11'],
    ['PBS', 'B', '20'],
    ['LNP', 'B', '30'],
  ]);
});

test('bar wide table: a row per category, a column per series, empty on a clash or a missing point', () => {
  const { panel, result } = barPanel();
  assert.deepEqual(plotWideTable(panel, result), [
    ['category', 'A', 'B'],
    ['PBS', '', '20'],
    ['LNP', '', '30'],
  ]);
  assert.deepEqual(
    plotPanelFiles(panel, result, 'p1').map((f) => f.path),
    ['data/p1_plot.csv', 'data/p1_long.csv'],
  );
});

test('scatter tables: series, x, y; the wide one pairs columns per series', () => {
  const panel = createPanel('S', 1, 'plot');
  panel.plot.kind = 'scatter';
  panel.plot.series.push({ id: 'sa', name: 'A', rgb: null }, { id: 'sb', name: 'B', rgb: null });
  const pt = (id: string, seriesId: string, x: number, y: number) => ({
    id,
    seriesId,
    category: null,
    value: null,
    x,
    y,
  });
  const r: PlotResult = {
    tool: 'plot',
    kind: 'scatter',
    orientation: null,
    categories: [],
    points: [pt('1', 'sa', 1, 2), pt('2', 'sa', 3, 4), pt('3', 'sb', 5, 6)],
    axisProblems: [],
    clashes: [],
  };
  assert.deepEqual(plotTable(panel, r)[3], ['B', '5', '6']);
  assert.deepEqual(plotWideTable(panel, r), [
    ['x_A', 'y_A', 'x_B', 'y_B'],
    ['1', '2', '5', '6'],
    ['3', '4', '', ''],
  ]);
});

test('pie table lists slices by row with sweep and color; a ring column only for nested rings', () => {
  const panel = createPanel('P', 1, 'polar');
  panel.polar.rings.push({ id: 'g1', r0: 0, r1: 100, total: null });
  const slice = (id: string, ringId: string, name: string) => ({
    id,
    ringId,
    name,
    percent: 25,
    sweep: 90,
    value: null,
    rgb: [255, 0, 0] as [number, number, number],
    printed: 25,
  });
  const result = (slices: ReturnType<typeof slice>[]): PolarResult => ({
    tool: 'polar',
    kind: 'pie',
    points: [],
    axisProblems: [],
    slices,
  });
  const t = polarTable(panel, result([slice('s', 'g1', 'A'), slice('t', 'g1', 'B')]));
  assert.deepEqual(t[0], ['slice', 'name', 'percent', 'sweep_deg', 'value', 'color']);
  assert.deepEqual(t[1], [1, 'A', '25', '90', '', '#ff0000']);
  assert.deepEqual(t[2], [2, 'B', '25', '90', '', '#ff0000']);
  panel.polar.rings.push({ id: 'g2', r0: 100, r1: 150, total: null });
  const u = polarTable(panel, result([slice('s', 'g1', 'A'), slice('t', 'g2', 'B')]));
  assert.deepEqual(u[0], ['ring', 'slice', 'name', 'percent', 'sweep_deg', 'value', 'color']);
  assert.deepEqual(u[2], [2, 1, 'B', '25', '90', '', '#ff0000']);
});
