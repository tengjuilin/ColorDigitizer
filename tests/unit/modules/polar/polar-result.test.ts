import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fillWedge } from '@tests/helpers/chart-paint.ts';
import { makeImage } from '@tests/helpers/images.ts';
import { test } from 'vitest';
import { TAU } from '@/core/imaging/polar/angles.ts';
import { detectWedges } from '@/core/imaging/polar/wedges.ts';
import { createPanel } from '@/core/project/project.ts';
import { setPolarKind, slicesFromWedges } from '@/modules/polar/polar-model.ts';
import { polarProblem, polarResult } from '@/modules/polar/polar-result.ts';
import type { Panel, PolarResult, Rgb } from '@/shared/types/index.ts';

const DEG = Math.PI / 180;
const COLORS: Rgb[] = [
  [31, 119, 180],
  [255, 127, 14],
  [44, 160, 44],
  [214, 39, 40],
];

const ok = (panel: Panel) => {
  const r = polarResult(panel);
  assert.ok(!r.error, r.error);
  return r as PolarResult;
};

test('a painted pie: detected slices give percents, sweeps and values in chart order', () => {
  const shares = [0.4, 0.3, 0.2, 0.1];
  const c = { x: 150, y: 150 };
  const img = makeImage(300, 300);
  let a = -Math.PI / 2;
  shares.forEach((s, i) => {
    fillWedge(img, c, 0, 120, a, a + s * TAU, COLORS[i]);
    a += s * TAU;
  });
  const panel = createPanel('P', 1, 'polar');
  assert.equal(polarProblem(panel), 'Place the center.');
  panel.polar.center = c;
  panel.polar.rings = [{ id: 'g', r0: 0, r1: 120, total: 250 }];
  assert.equal(polarProblem(panel), 'Detect slices or add boundaries.');
  let n = 0;
  panel.polar.slices = slicesFromWedges(detectWedges(img, c, { r0: 0, r1: 120 }), 'g', () => `s${++n}`);
  panel.polar.slices.find((x) => x.rgb.join() === COLORS[1].join())!.name = 'Second';
  const r = ok(panel);
  assert.equal(r.slices.length, 4);
  r.slices.forEach((s, i) => {
    assert.ok(Math.abs(s.percent - shares[i] * 100) < 0.5, `${i}: ${s.percent}`);
    assert.ok(Math.abs(s.sweep - shares[i] * 360) < 1, `${i}: ${s.sweep}`);
    assert.ok(Math.abs(s.value! - shares[i] * 250) < 1.25, `${i}: ${s.value}`);
    assert.deepEqual(s.rgb, COLORS[i]);
  });
  assert.deepEqual(
    r.slices.map((s) => s.name),
    ['Slice 1', 'Second', 'Slice 3', 'Slice 4'],
  );
  assert.ok(Math.abs(r.slices.reduce((s, x) => s + x.percent, 0) - 100) < 1e-9);
  panel.polar.angleUnit = 'rad';
  panel.polar.rings[0].total = null;
  const rad = ok(panel);
  assert.ok(Math.abs(rad.slices[0].sweep - 0.4 * TAU) < DEG);
  assert.equal(rad.slices[0].value, null);
});

interface Truth {
  series: unknown[];
  polar: {
    center: { x: number; y: number };
    zeroDeg: number;
    clockwise: boolean;
    angleTicks: { value: number; pos: { x: number; y: number } }[];
    radial: { scale: 'linear'; v0: number; v1: number; ticks: { value: number; pos: { x: number; y: number } }[] };
    points: { series: number; theta: number; r: number; page: { x: number; y: number } }[];
  };
}

const truth: Truth = JSON.parse(
  readFileSync(new URL('../../../fixtures/charts/polar-scatter.json', import.meta.url), 'utf8'),
);

// The polar-scatter fixture as a panel: its center, radius and angle ticks and points at their page positions.
function scatterPanel(): Panel {
  const panel = createPanel('P', 1, 'polar');
  const polar = panel.polar;
  setPolarKind(polar, 'polar-scatter');
  polar.center = truth.polar.center;
  polar.radial.ticks = truth.polar.radial.ticks.map((t, i) => ({ id: `k${i}`, ...t.pos, value: t.value }));
  polar.angleTicks = truth.polar.angleTicks.map((t, i) => ({ id: `a${i}`, ...t.pos, value: t.value }));
  polar.series = truth.series.map((_, i) => ({
    id: `S${i}`,
    name: `S${i}`,
    rgb: [0, 0, 0],
    marker: null,
    hollow: false,
    line: null,
    ignored: [],
  }));
  polar.points = truth.polar.points.map((p, i) => ({
    id: `p${i}`,
    seriesId: `S${p.series}`,
    ...p.page,
    categoryId: null,
    err: { x: { lo: null, hi: null }, y: { lo: null, hi: null } },
    src: 'user',
  }));
  return panel;
}

test('polar scatter fixture: every point within 1° and 1% of the radial range', () => {
  const panel = scatterPanel();
  // Placed out of series order: results still come by series, then in the order placed.
  panel.polar.points.reverse();
  const r = ok(panel);
  assert.equal(r.points.length, truth.polar.points.length);
  const bySeries = r.points.map((p) => p.seriesId);
  assert.deepEqual(bySeries, [...bySeries].sort());
  const range = truth.polar.radial.v1 - truth.polar.radial.v0;
  for (const p of r.points) {
    const t = truth.polar.points[Number(p.id.slice(1))];
    const dTheta = Math.abs(((p.theta! - t.theta + 540) % 360) - 180);
    assert.ok(dTheta < 1, `${p.id}: θ ${p.theta} vs ${t.theta}`);
    assert.ok(Math.abs(p.r! - t.r) < 0.01 * range, `${p.id}: r ${p.r} vs ${t.r}`);
    assert.equal(p.spokeId, null);
  }
  assert.deepEqual(r.axisProblems, []);
});

test('polar scatter on a log10 radius, with fallback angles (3 o’clock, counter-clockwise)', () => {
  const panel = createPanel('P', 1, 'polar');
  const polar = panel.polar;
  setPolarKind(polar, 'polar-scatter');
  polar.center = { x: 200, y: 200 };
  polar.radial.scale = 'log10';
  // 1 at 20 px, 10 at 70 px, 100 at 120 px.
  polar.radial.ticks = [
    { id: 'a', x: 220, y: 200, value: 1 },
    { id: 'b', x: 200, y: 130, value: 10 },
    { id: 'c', x: 80, y: 200, value: 100 },
  ];
  polar.series = [{ id: 'S', name: 'S', rgb: [0, 0, 0], marker: null, hollow: false, line: null, ignored: [] }];
  const at = (deg: number, px: number) => ({
    id: `p${deg}`,
    seriesId: 'S',
    x: 200 + px * Math.cos(-deg * DEG),
    y: 200 + px * Math.sin(-deg * DEG),
    categoryId: null,
    err: { x: { lo: null, hi: null }, y: { lo: null, hi: null } },
    src: 'user' as const,
  });
  polar.points = [at(30, 45), at(200, 95)];
  const r = ok(panel);
  assert.ok(Math.abs(r.points[0].theta! - 30) < 1e-9);
  assert.ok(Math.abs(r.points[0].r! - 10 ** 0.5) < 1e-9);
  assert.ok(Math.abs(r.points[1].theta! - 200) < 1e-9);
  assert.ok(Math.abs(r.points[1].r! - 10 ** 1.5) < 1e-9);
  polar.radial.ticks[2].value = 0;
  assert.equal(polarProblem(panel), 'Log scale needs positive radius tick values.');
});

test('polar scatter problems: center, radius ticks, angle ticks; a radius tick off the line is named', () => {
  const panel = scatterPanel();
  panel.polar.center = null;
  assert.equal(polarProblem(panel), 'Place the center.');
  panel.polar.center = truth.polar.center;
  const ticks = panel.polar.radial.ticks;
  panel.polar.radial.ticks = ticks.slice(0, 1);
  assert.equal(polarProblem(panel), 'Add at least two radius ticks with numeric values.');
  panel.polar.radial.ticks = ticks;
  panel.polar.angleTicks[1].value = 60; // 45° mark typed as 60
  assert.match(polarProblem(panel) ?? '', /angle ticks disagree/);
  panel.polar.angleTicks[1].value = 45;
  ticks[1].value = 0.6; // 0.5 typed as 0.6
  assert.match(ok(panel).axisProblems[0], /^Check the values: the radius tick at 0\.6 is /);
  // Any one of three may be the wrong one.
  panel.polar.radial.ticks = ticks.slice(0, 3);
  assert.match(ok(panel).axisProblems[0], /ticks at .*, at 0\.6, at .*: one of them is /);
});

test('other kinds give no values yet', () => {
  const panel = scatterPanel();
  setPolarKind(panel.polar, 'radar');
  const r = ok(panel);
  assert.deepEqual([r.slices, r.points], [[], []]);
});
