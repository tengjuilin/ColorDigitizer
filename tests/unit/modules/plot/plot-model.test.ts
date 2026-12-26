import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createPanel } from '@/core/project/project.ts';
import {
  axisDir,
  axisPointsLowFirst,
  axisProblem,
  axisValue,
  categoriesOf,
  clashesOf,
  groupByPosition,
  markTyped,
  orientationOf,
  plotAxisMisfit,
  plotProblem,
  plotResult,
  sameGroupPoint,
  seriesHex,
  setDefaultValue,
  settleAxisDefaults,
} from '@/modules/plot/plot-model.ts';
import type { Panel, PlotResult } from '@/shared/types/index.ts';

const tick = (x: number, y: number, value: number) => ({ id: `k${x}-${y}`, x, y, value });

// A vertical bar plot: value 0 at page y 400, 100 at y 100 (3 px per unit), clicked a little off the axis.
function barPanel(): Panel {
  const p = createPanel('P', 1, 'plot');
  p.plot.kind = 'bar';
  p.plot.value.points = [tick(50, 400, 0), tick(52, 100, 100)];
  p.plot.series.push({ id: 'mean', name: 'Mean', rgb: null }, { id: 'up', name: 'SD upper', rgb: [0, 0, 0] });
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

test('small values on a log axis over many decades are not 0', () => {
  const p = barPanel();
  p.plot.value.scale = 'log10';
  p.plot.value.points = [tick(50, 400, 1e-12), tick(50, 100, 1)];
  near(axisValue(p.plot, 'value')!({ x: 0, y: 375 }) / 1e-11, 1, 1e-9);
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

const pt = (id: string, seriesId: string, x: number, y: number) => ({ id, seriesId, x, y });

test('a bar plot: categories by position, points by category, series and place across', () => {
  const p = barPanel();
  // Means and upper error ends, one each per bar, clicked a little apart.
  p.plot.points = [
    pt('u2', 'up', 202, 200),
    pt('m1', 'mean', 100, 280),
    pt('m2', 'mean', 200, 220),
    pt('u1', 'up', 99, 250),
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
      ['u1', 0],
      ['m2', 1],
      ['u2', 1],
    ],
  );
  near(r.points[0].value, 40);
  assert.deepEqual(r.clashes, []);
  assert.equal(plotProblem({ ...p, plot: { ...p.plot, points: [] } }), 'Add points.');
});

test('as many categories as the legend group with the most points', () => {
  const p = barPanel();
  // The first and third of three grouped series (the bar-grouped fixture): the gaps alone give a category per bar.
  const first = [117, 235, 352];
  const third = [180, 298, 415];
  p.plot.points = [
    ...first.map((x, i) => pt(`a${i}`, 'mean', x, 300)),
    ...third.map((x, i) => pt(`c${i}`, 'up', x, 300)),
  ];
  const { categories, of } = categoriesOf(p.plot);
  assert.equal(categories.length, 3);
  assert.deepEqual(
    ['a0', 'c0', 'a1', 'c1', 'a2', 'c2'].map((id) => of.get(id)),
    [0, 0, 1, 1, 2, 2],
  );
  // A legend group with fewer points takes the nearest categories in order, even clicked 12 px off its bar's
  // middle (k-means on all positions moved 427 into the last category).
  p.plot.points = [
    ...first.map((x, i) => pt(`a${i}`, 'mean', x, 300)),
    pt('c0', 'up', 180, 300),
    pt('c2', 'up', 427, 300),
  ];
  const fewer = categoriesOf(p.plot);
  assert.equal(fewer.categories.length, 3);
  assert.deepEqual(
    ['a0', 'c0', 'a1', 'a2', 'c2'].map((id) => fewer.of.get(id)),
    [0, 0, 1, 2, 2],
  );
  // Legend order settles offsets that repeat every spacing: LNP-B (after PBS) at Day 1 and Day 7, the second
  // clicked 12 px off its bar's middle, fits PBS's Day 3 and Day 14 shifted left too (the browser case).
  p.plot.points = [
    ...[117.1, 234.7, 352.3, 469.9].map((x, i) => pt(`a${i}`, 'mean', x, 300)),
    pt('c0', 'up', 180.1, 300),
    pt('c2', 'up', 427.7, 300),
  ];
  const later = categoriesOf(p.plot);
  assert.deepEqual([later.of.get('c0'), later.of.get('c2')], [0, 2]);
  // Earlier in the legend than the full series: shifted left instead.
  p.plot.series.reverse();
  const earlier = categoriesOf(p.plot);
  assert.deepEqual([earlier.of.get('c0'), earlier.of.get('c2')], [1, 3]);
  p.plot.series.reverse();
  // A lone point of a later series: the category to its left, even nearer the next middle (180 is 63 px right of
  // Day 1, 55 px left of Day 3).
  p.plot.points = [...first.map((x, i) => pt(`a${i}`, 'mean', x, 300)), pt('c0', 'up', 180, 300)];
  assert.equal(categoriesOf(p.plot).of.get('c0'), 0);
  // A lone point goes to the nearest middle: the second of three series' bar in Day 3.
  p.plot.points = [...first.map((x, i) => pt(`a${i}`, 'mean', x, 300)), pt('b1', 'up', 266, 300)];
  assert.equal(categoriesOf(p.plot).of.get('b1'), 1);
  p.plot.points = [
    ...first.map((x, i) => pt(`a${i}`, 'mean', x, 300)),
    ...third.map((x, i) => pt(`c${i}`, 'up', x, 300)),
  ];
  // A typed count wins; too few categories put two points of a series in one, named as clashes.
  p.plot.categoryCount = 2;
  const two = categoriesOf(p.plot);
  assert.equal(two.categories.length, 2);
  assert.deepEqual(clashesOf(p.plot, two.of), [
    { seriesId: 'mean', category: 0, count: 2 },
    { seriesId: 'up', category: 1, count: 2 },
  ]);
  assert.equal((plotResult(p) as PlotResult).clashes.length, 2);
});

test('sameGroupPoint: a click on a bar the legend group already has moves its point', () => {
  const p = barPanel();
  // One point so far: within tolOne of it is the same bar.
  p.plot.points = [pt('m1', 'mean', 100, 280)];
  assert.equal(sameGroupPoint(p.plot, 'mean', { x: 108, y: 300 }, 10), 'm1');
  assert.equal(sameGroupPoint(p.plot, 'mean', { x: 160, y: 300 }, 10), null);
  // Another legend group at the same place adds its own point.
  assert.equal(sameGroupPoint(p.plot, 'up', { x: 100, y: 250 }, 10), null);
  // Bars 100 px apart: up to 40 px from a point is its bar, the next bar adds one.
  p.plot.points.push(pt('m2', 'mean', 200, 220));
  assert.equal(sameGroupPoint(p.plot, 'mean', { x: 230, y: 300 }, 10), 'm2');
  assert.equal(sameGroupPoint(p.plot, 'mean', { x: 300, y: 300 }, 10), null);
  // A skipped bar (two spacings apart) is not the same bar as either neighbour.
  p.plot.points = [pt('m1', 'mean', 100, 280), pt('m3', 'mean', 300, 280)];
  assert.equal(sameGroupPoint(p.plot, 'mean', { x: 200, y: 300 }, 10), null);
  // Scatter and line plots always add.
  p.plot.kind = 'scatter';
  assert.equal(sameGroupPoint(p.plot, 'mean', { x: 100, y: 280 }, 10), null);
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
  assert.equal(seriesHex(p.plot, 'up'), '#000000');
  assert.equal(seriesHex(p.plot, 'mean'), '#0072b2');
});

// Every bar has its upper error end in a legend group of its own, listed after all the bars (as the agent adds
// them), and one axes group has none.
test('error ends without a point in one axes group stay on their own bars', () => {
  const ids = ['Control', 'Drug', 'Drug2'];
  for (const bars of [2, 3])
    for (const gap of [0.5, 1, 1.5])
      for (let owner = 0; owner < bars; owner++)
        for (const lacks of [0, 2, 4])
          for (const off of [0, 3]) {
            const p = barPanel();
            const w = 30;
            const x = (g: number, s: number) => 100 + g * (bars + gap) * w + s * w;
            const groups = [0, 1, 2, 3, 4];
            const have = groups.filter((g) => g !== lacks);
            p.plot.series = [...ids.slice(0, bars), 'upper'].map((id) => ({ id, name: id, rgb: null }));
            p.plot.points = [
              ...ids.slice(0, bars).flatMap((id, s) => groups.map((g) => pt(`${id}${g}`, id, x(g, s), 300))),
              ...have.map((g) => pt(`u${g}`, 'upper', x(g, owner) + (g % 2 ? off : -off), 250)),
            ];
            const { of } = categoriesOf(p.plot);
            assert.deepEqual(
              have.map((g) => of.get(`u${g}`)),
              have,
              `${bars} bars, gap ${gap}, ends of bar ${owner + 1}, none in group ${lacks + 1}, ${off} px off`,
            );
          }
});

test('a tick off the line through the others is found from three ticks on', () => {
  const { plot } = barPanel();
  plot.value.points = [0, 20, 80, 60, 80].map((v, i) => tick(50, 400 - 75 * i, v));
  const m = plotAxisMisfit(plot, 'value')!;
  assert.equal(m.index, 2);
  near(m.miss, 0.5);
  plot.value.points = plot.value.points.slice(0, 2);
  assert.equal(plotAxisMisfit(plot, 'value'), null);
});

test('axis points: low end first, and the 0 / 1 defaults go to the low and high ends', () => {
  const fresh = (x: number, y: number, value: number) => {
    const k = tick(x, y, value);
    setDefaultValue(k, value);
    return k;
  };
  // The top tick clicked first: its default 0 moves to the bottom point.
  const y = { scale: 'linear' as const, points: [fresh(50, 100, 0), fresh(50, 400, 1)] };
  settleAxisDefaults(y);
  assert.deepEqual(
    axisPointsLowFirst(y).map((k) => [k.y, k.value]),
    [
      [400, 0],
      [100, 1],
    ],
  );
  // A typed value stays, and so does the other point's.
  const x = { scale: 'linear' as const, points: [tick(300, 50, 5), fresh(100, 50, 1)] };
  settleAxisDefaults(x);
  assert.deepEqual(
    axisPointsLowFirst(x).map((k) => [k.x, k.value]),
    [
      [100, 1],
      [300, 5],
    ],
  );
  // Also a typed 0, which only looks like the default: the top of an axis of negative values.
  const typed = fresh(50, 100, 0);
  markTyped(typed);
  const negative = { scale: 'linear' as const, points: [typed, fresh(50, 400, 1)] };
  settleAxisDefaults(negative);
  assert.deepEqual(
    negative.points.map((k) => [k.y, k.value]),
    [
      [100, 0],
      [400, 1],
    ],
  );
  // One point: placement order, unchanged.
  const one = { scale: 'linear' as const, points: [fresh(50, 100, 0)] };
  settleAxisDefaults(one);
  assert.deepEqual(axisPointsLowFirst(one), one.points);
});
