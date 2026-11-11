import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { Panel, PlotResult } from '../../types/index.ts';
import { createPanel } from '../project/project.ts';
import {
  axisDir,
  axisProblem,
  axisValue,
  categoriesOf,
  groupByPosition,
  orientationOf,
  plotProblem,
  plotResult,
  seriesHex,
} from './plot-model.ts';

const tick = (x: number, y: number, value: number) => ({ id: `k${x}-${y}`, x, y, value });

// A vertical bar plot: value 0 at page y 400, 100 at y 100 (3 px per unit), clicked a little off the axis.
function barPanel(): Panel {
  const p = createPanel('P', 1, 'plot');
  p.plot.kind = 'bar';
  p.plot.value.points = [tick(50, 400, 0), tick(52, 100, 100)];
  p.plot.series.push({ id: 'mean', name: 'Mean', rgb: null }, { id: 'dots', name: 'Dots', rgb: [0, 0, 0] });
  return p;
}

const near = (a: number | null, b: number, tol = 1e-9) =>
  assert.ok(a !== null && Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('a value axis reads the page direction its two points lie apart in', () => {
  const p = barPanel();
  assert.equal(axisDir(p.plot.value), 'y');
  assert.equal(orientationOf(p.plot), 'vertical');
  const V = axisValue(p.plot, 'value')!;
  near(V({ x: 300, y: 250 }), 50);
  near(V({ x: 0, y: 400 }), 0);
  p.plot.value.points = [tick(100, 300, 0), tick(400, 302, 10)];
  assert.equal(orientationOf(p.plot), 'horizontal');
  near(axisValue(p.plot, 'value')!({ x: 250, y: 0 }), 5);
});

test('log axes interpolate in log10; problems name what is missing', () => {
  const p = barPanel();
  p.plot.value.scale = 'log10';
  p.plot.value.points = [tick(50, 400, 1), tick(50, 100, 1000)];
  near(axisValue(p.plot, 'value')!({ x: 0, y: 300 }), 10, 1e-9);
  p.plot.value.points[0].value = 0;
  assert.match(axisProblem(p.plot, 'value')!, /positive/);
  p.plot.value.points = [tick(50, 400, 1)];
  assert.equal(axisProblem(p.plot, 'value'), 'Place two points on the value axis.');
  p.plot.value.points.push(tick(50, 100, Number.NaN));
  assert.equal(axisProblem(p.plot, 'value'), 'Type the values of the value axis points.');
  p.plot.value.points[1].value = 1;
  assert.match(axisProblem(p.plot, 'value')!, /different values/);
});

test('groupByPosition: one point per bar, tops with error ends, jittered dots, grouped bars', () => {
  // Evenly spaced bars, one top each.
  assert.deepEqual(groupByPosition([100, 160, 220]), [0, 1, 2]);
  // A top and its error ends at the same place, in any order.
  assert.deepEqual(groupByPosition([160, 100, 100.5, 160, 99.5]), [1, 0, 0, 1, 0]);
  // Dots spread over each bar, categories 60 px apart.
  assert.deepEqual(groupByPosition([92, 96, 100, 104, 109, 152, 158, 161, 166]), [0, 0, 0, 0, 0, 1, 1, 1, 1]);
  // Grouped bars: two series 20 px apart in each category, categories 80 px apart.
  assert.deepEqual(groupByPosition([90, 110, 170, 190, 250, 270]), [0, 0, 1, 1, 2, 2]);
  // Three touching bars per category (31 px apart), groups 55 px apart (the bar-grouped fixture), clicked ±1 px.
  assert.deepEqual(groupByPosition([117, 149, 180, 235, 266, 298, 352, 384, 415]), [0, 0, 0, 1, 1, 1, 2, 2, 2]);
  // A count overrides the gaps; nothing in, nothing out.
  assert.deepEqual(groupByPosition([90, 110, 170, 190], 4), [0, 1, 2, 3]);
  assert.deepEqual(groupByPosition([90, 110, 170, 190], 1), [0, 0, 0, 0]);
  // The first and third of three grouped series: gaps inside a category (63 px) wider than between (55 px), so
  // the gaps alone give one category per bar; a count of 2 pairs them up.
  assert.deepEqual(groupByPosition([117, 180, 235, 298]), [0, 1, 2, 3]);
  assert.deepEqual(groupByPosition([117, 180, 235, 298], 2), [0, 0, 1, 1]);
  assert.deepEqual(groupByPosition([298, 117, 235, 180], 2), [1, 0, 1, 0]);
  assert.deepEqual(groupByPosition([]), []);
});

test('a bar plot: categories by position, points by category, series and place across', () => {
  const p = barPanel();
  const pt = (id: string, seriesId: string, x: number, y: number) => ({ id, seriesId, x, y });
  p.plot.points = [
    pt('d2', 'dots', 205, 250),
    pt('m1', 'mean', 100, 280),
    pt('d1', 'dots', 95, 300),
    pt('m2', 'mean', 200, 220),
    pt('d0', 'dots', 104, 260),
  ];
  p.plot.categoryNames = ['PBS'];
  assert.equal(categoriesOf(p.plot).categories.length, 2);
  const r = plotResult(p) as PlotResult;
  assert.equal(r.orientation, 'vertical');
  assert.deepEqual(
    r.categories.map((c) => c.name),
    ['PBS', 'Axes group 2'],
  );
  assert.deepEqual(
    r.points.map((q) => [q.id, q.category]),
    [
      ['m1', 0],
      ['d1', 0],
      ['d0', 0],
      ['m2', 1],
      ['d2', 1],
    ],
  );
  near(r.points[0].value, 40);
  assert.equal(plotProblem({ ...p, plot: { ...p.plot, points: [] } }), 'Add points.');
});

test('scatter and line: two axes that run different ways; lines sorted along x', () => {
  const p = createPanel('S', 1, 'plot');
  p.plot.kind = 'line';
  p.plot.x.points = [tick(100, 400, 0), tick(300, 401, 10)];
  p.plot.y.points = [tick(100, 400, 0), tick(100, 200, 1)];
  p.plot.series.push({ id: 's', name: 'S', rgb: null });
  p.plot.points = [
    { id: 'b', seriesId: 's', x: 200, y: 300 },
    { id: 'a', seriesId: 's', x: 120, y: 400 },
  ];
  const r = plotResult(p) as PlotResult;
  assert.deepEqual(
    r.points.map((q) => q.id),
    ['a', 'b'],
  );
  near(r.points[1].x, 5);
  near(r.points[1].y, 0.5);
  p.plot.y.points = [tick(100, 400, 0), tick(200, 400, 1)];
  assert.match(plotProblem(p)!, /side by side/);
});

test('series colors: picked, else the palette by place', () => {
  const p = barPanel();
  assert.equal(seriesHex(p.plot, 'dots'), '#000000');
  assert.equal(seriesHex(p.plot, 'mean'), '#0072b2');
});
