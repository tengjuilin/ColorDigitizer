import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createPlotSettings } from '@/core/project/chart-project.ts';
import {
  addAxisPoint,
  addPoint,
  addSeries,
  removePoints,
  removeSeries,
  renameSeries,
  setAxisPoints,
  setCategoryCount,
  setCategoryName,
} from '@/modules/plot/plot-edit.ts';
import { axisValue } from '@/modules/plot/plot-model.ts';

test('axis points: defaults settle low end first, a restart empties a full axis, typed values stay', () => {
  const plot = createPlotSettings();
  plot.kind = 'bar';
  addAxisPoint(plot, 'value', { x: 50, y: 100 });
  addAxisPoint(plot, 'value', { x: 50, y: 400 });
  // Top clicked first: 0 still goes to the bottom.
  assert.deepEqual(
    plot.value.points.map((k) => [k.y, k.value]),
    [
      [100, 1],
      [400, 0],
    ],
  );
  addAxisPoint(plot, 'value', { x: 50, y: 300 }, { restart: true, value: 5 });
  assert.equal(plot.value.points.length, 1);
  assert.equal(plot.value.points[0].value, 5);
  setAxisPoints(
    plot,
    'value',
    [
      { at: { x: 50, y: 400 }, value: 0 },
      { at: { x: 50, y: 100 }, value: 100 },
    ],
    'linear',
  );
  assert.ok(Math.abs((axisValue(plot, 'value')?.({ x: 0, y: 250 }) ?? 0) - 50) < 1e-9);
});

test('series and points: a bar series keeps one point per axes group', () => {
  const plot = createPlotSettings();
  plot.kind = 'bar';
  setAxisPoints(plot, 'value', [
    { at: { x: 50, y: 400 }, value: 0 },
    { at: { x: 50, y: 100 }, value: 100 },
  ]);
  const s = addSeries(plot);
  assert.equal(s.name, 'Legend group 1');
  assert.equal(addSeries(plot, { name: 'SD' }).name, 'SD');
  const a = addPoint(plot, s.id, { x: 100, y: 200 }, 5);
  addPoint(plot, s.id, { x: 200, y: 250 }, 5);
  const again = addPoint(plot, s.id, { x: 102, y: 180 }, 5);
  assert.deepEqual(again, { id: a.id, moved: true });
  assert.equal(plot.points.length, 2);
  assert.ok(renameSeries(plot, s.id, 'Mean'));
  assert.equal(removePoints(plot, [a.id]), 1);
  removeSeries(plot, s.id);
  assert.equal(plot.points.length, 0);
  assert.equal(plot.series.length, 1);
});

test('categories: count and names', () => {
  const plot = createPlotSettings();
  setCategoryCount(plot, 0);
  assert.equal(plot.categoryCount, null);
  setCategoryCount(plot, 3.4);
  assert.equal(plot.categoryCount, 3);
  setCategoryName(plot, 2, 'C');
  assert.deepEqual(plot.categoryNames, ['', '', 'C']);
});
