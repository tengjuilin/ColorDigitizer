import assert from 'node:assert/strict';
import { test } from 'vitest';
import { plotHasWork, polarHasWork } from './chart-project.ts';
import { createPanel, createProject, parseProject, rescalePanel, serializeProject } from './project.ts';

function plotProject() {
  const project = createProject('plot');
  const p = project.panels[0];
  p.plot.kind = 'bar';
  p.plot.value.scale = 'log10';
  p.plot.value.points.push({ id: 'k1', x: 100, y: 350, value: 1 }, { id: 'k2', x: 100, y: 50, value: Number.NaN });
  p.plot.series.push({ id: 's-old', name: 'Control', rgb: [200, 30, 30] }, { id: 's2', name: 'Dots', rgb: null });
  p.plot.points.push({ id: 'e1', seriesId: 's-old', x: 150, y: 120 }, { id: 'e2', seriesId: 's2', x: 160, y: 130 });
  p.plot.categoryNames = ['PBS'];
  p.plot.categoryCount = 2;
  return project;
}

test('a plot panel round-trips through project.json with fresh ids and its references kept', () => {
  const project = plotProject();
  const json = JSON.parse(JSON.stringify(serializeProject(project)));
  assert.equal(json.version, 3);
  assert.equal(json.panels[0].tool, 'plot');
  assert.equal(json.panels[0].polar, undefined);
  const back = parseProject(json).panels[0];
  assert.equal(back.tool, 'plot');
  const plot = back.plot;
  assert.equal(plot.kind, 'bar');
  assert.equal(plot.value.scale, 'log10');
  assert.equal(plot.value.points[0].value, 1);
  assert.ok(Number.isNaN(plot.value.points[1].value));
  assert.deepEqual(
    plot.series.map((s) => [s.name, s.rgb]),
    [
      ['Control', [200, 30, 30]],
      ['Dots', null],
    ],
  );
  assert.equal(plot.points[0].seriesId, plot.series[0].id);
  assert.notEqual(plot.points[0].seriesId, 's-old');
  assert.deepEqual([plot.points[1].x, plot.points[1].y], [160, 130]);
  assert.deepEqual(plot.categoryNames, ['PBS']);
  assert.equal(plot.categoryCount, 2);
});

test('points of a missing series are dropped, not an error; an axis keeps two points', () => {
  const json = JSON.parse(JSON.stringify(serializeProject(plotProject())));
  json.panels[0].plot.series = [json.panels[0].plot.series[1]];
  json.panels[0].plot.value.points.push({ x: 1, y: 2, value: 3 });
  const plot = parseProject(json).panels[0].plot;
  assert.equal(plot.points.length, 1);
  assert.equal(plot.value.points.length, 2);
});

test('a polar panel round-trips slices and rings', () => {
  const project = createProject('polar');
  const p = project.panels[0];
  p.polar.center = { x: 200, y: 200 };
  p.polar.radius = 150;
  p.polar.rings.push({ id: 'g1', r0: 0, r1: 150, total: 300 });
  p.polar.slices.push({
    id: 'e9',
    ringId: 'g1',
    a0: -Math.PI / 2,
    a1: 0,
    rgb: [10, 20, 30],
    name: 'A',
    printed: 25,
    src: 'auto',
  });
  const back = parseProject(JSON.parse(JSON.stringify(serializeProject(project)))).panels[0];
  assert.deepEqual(back.polar.center, { x: 200, y: 200 });
  assert.equal(back.polar.rings[0].total, 300);
  assert.equal(back.polar.slices[0].ringId, back.polar.rings[0].id);
  assert.deepEqual(back.polar.slices[0].rgb, [10, 20, 30]);
  assert.equal(back.polar.clockwise, true);
});

test('rescalePanel moves axis points and data points', () => {
  const p = plotProject().panels[0];
  rescalePanel(p, 2);
  assert.deepEqual([p.plot.value.points[0].x, p.plot.value.points[0].y], [200, 700]);
  assert.deepEqual([p.plot.points[0].x, p.plot.points[0].y], [300, 240]);
});

test('chart work makes a panel non-empty', () => {
  const p = createPanel('P', 1, 'plot');
  assert.equal(plotHasWork(p.plot), false);
  p.plot.series.push({ id: 's', name: 'S', rgb: null });
  assert.equal(plotHasWork(p.plot), true);
  const q = createPanel('Q', 1, 'polar');
  assert.equal(polarHasWork(q.polar), false);
  q.polar.center = { x: 1, y: 1 };
  assert.equal(polarHasWork(q.polar), true);
});
