// @vitest-environment jsdom
// Plot and Polar decision tools on the chart fixtures, with a simulated decision model (tests/helpers/chart-harness.ts):
// three jitters of its boxes per chart. Target (user, 2026-11-11): every value within 0.1% of the tick range
// (bars, boxes) or 0.1 percentage points (pies, donuts).
import assert from 'node:assert/strict';
import { loadChartFixture } from '@tests/helpers/chart-fixtures.ts';
import {
  fakeRenderView,
  fakeWorkspace,
  runChart,
  simulatedJev,
  type TruthChart,
  type TruthPie,
  type TruthPlot,
} from '@tests/helpers/chart-harness.ts';
import { test } from 'vitest';
import { createChartDecisionTools } from '@/modules/agent/decision-tools-chart.ts';
import { newUsage } from '@/modules/agent/run-messages.ts';
import type { RenderedView } from '@/shared/types/index.ts';

const BARS = [
  'bar-simple',
  'bar-grouped',
  'bar-stacked',
  'bar-hollow',
  'bar-horizontal',
  'bar-log',
  'box',
  'box-hollow',
];
const PIES = ['pie', 'donut', 'pie-start-east-ccw'];
const JITTERS = [
  { jitter: 0, seed: 1 },
  { jitter: 6, seed: 2 },
  { jitter: 12, seed: 3 },
];

for (const name of [...BARS, ...PIES]) {
  test(`decision tools: ${name}`, async () => {
    const { img, truth } = loadChartFixture<TruthChart>(name);
    const limit = truth.tool === 'polar' ? 0.1 : 0.001;
    for (const sim of JITTERS) {
      const s = await runChart(img, [truth], truth, sim);
      const unit = truth.tool === 'polar' ? 'points' : '% of range';
      const max = truth.tool === 'polar' ? s.max : s.max * 100;
      assert.equal(s.missing, 0, `${name} jitter ${sim.jitter}: ${s.missing} values missing\n${s.log.join('\n')}`);
      assert.ok(
        s.max < limit,
        `${name} jitter ${sim.jitter}: max error ${max.toFixed(3)} ${unit}\n${s.log.join('\n')}`,
      );
      // No false alarm about ticks that are right.
      assert.doesNotMatch(s.log.join('\n'), /off the line/);
    }
  });
}

// Composite pages: each bar or pie chart located among three neighbours.
for (const page of ['page-1', 'page-2', 'page-3', 'page-4']) {
  test(`decision tools on ${page}`, async () => {
    const { img, truth } = loadChartFixture<{ charts: TruthChart[] }>(page);
    const wanted = truth.charts.filter(
      (c): c is TruthPlot | TruthPie =>
        (c.tool === 'plot' && (c.kind === 'bar' || c.kind === 'box')) ||
        (c.tool === 'polar' && (c.kind === 'pie' || c.kind === 'donut')),
    );
    for (const c of wanted) {
      const s = await runChart(img, truth.charts, c, { jitter: 8, seed: 7 });
      const limit = c.tool === 'polar' ? 0.1 : 0.001;
      assert.equal(s.missing, 0, `${page} ${c.name}: ${s.missing} missing\n${s.log.join('\n')}`);
      assert.ok(s.max < limit, `${page} ${c.name}: max error ${s.max}\n${s.log.join('\n')}`);
    }
  });
}

// The 1% limit was applied twice, so on a 0–100 axis nothing was ever reported.
test('decision tools: a misread tick is named, and check_panel fails until it is right', async () => {
  const { img, truth } = loadChartFixture<TruthPlot>('bar-simple');
  const { ws, api, project } = fakeWorkspace(img, 'plot');
  const frames = new Map<string, RenderedView['frame']>();
  const tools = createChartDecisionTools('plot', ws, api, {
    renderView: fakeRenderView(img, frames, []),
    decide: simulatedJev([truth], { jitter: 0, seed: 1 }, frames),
    usage: newUsage(),
    kinds: ['bar'],
  });
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await tools.call(name, args);
    assert.ok(r.ok, r.ok ? '' : r.error);
    return String(r.result);
  };
  await call('locate_chart', { name: 'bar-simple', description: 'the chart "bar-simple"', kind: 'bar' });
  // Top to bottom: y1 is 100, y6 is 0.
  const ticks = [100, 80, 60, 40, 20, 0].map((value, i) => ({ label: `y${i + 1}`, value }));
  const misread = ticks.map((t) => (t.value === 80 ? { ...t, value: 160 } : t));
  assert.match(await call('set_axis_ticks', { axis: 'value', ticks: misread }), /tick y2 \(160\) is .*off the line/);
  assert.match(await call('check_panel', {}), /^Problems: .*tick at 160 is/);
  assert.equal(project.panels.length, 1);
  assert.match(await call('set_axis_ticks', { axis: 'value', ticks }), /is calibrated from 6 ticks/);
  assert.doesNotMatch(await call('check_panel', {}), /off the line/);
});

// Two locates in one turn (real Sonnet on page-2 sent both at once): each chart gets its own panel, though the
// first has no axis points yet.
test('decision tools: two locate_chart calls in a row fill two panels', async () => {
  const { img, truth } = loadChartFixture<{ charts: TruthChart[] }>('page-2');
  const { ws, api, project } = fakeWorkspace(img, 'plot');
  const frames = new Map<string, RenderedView['frame']>();
  const tools = createChartDecisionTools('plot', ws, api, {
    renderView: fakeRenderView(img, frames, []),
    decide: simulatedJev(truth.charts, { jitter: 0, seed: 1 }, frames),
    usage: newUsage(),
    kinds: ['bar'],
  });
  for (const name of ['bar-grouped', 'box']) {
    const r = await tools.call('locate_chart', { name, description: `the chart "${name}"`, kind: 'bar' });
    assert.ok(r.ok, r.ok ? '' : r.error);
  }
  assert.deepEqual(
    project.panels.map((p) => p.name),
    ['bar-grouped', 'box'],
  );
});

// Real Sonnet sent its own rough boxes on the first locates of real bar-20: they are ignored until a redo.
test('decision tools: a box on the first locate_chart still asks the decision model', async () => {
  const { img, truth } = loadChartFixture<{ charts: TruthChart[] }>('page-2');
  const { ws, api, project } = fakeWorkspace(img, 'plot');
  const frames = new Map<string, RenderedView['frame']>();
  const jev = simulatedJev(truth.charts, { jitter: 0, seed: 1 }, frames);
  let asked = 0;
  const tools = createChartDecisionTools('plot', ws, api, {
    renderView: fakeRenderView(img, frames, []),
    decide: (body, opts) => (asked++, jev(body, opts)),
    usage: newUsage(),
    kinds: ['bar'],
  });
  const box = { x0: 0, y0: 0, x1: 300, y1: 300 };
  const first = await tools.call('locate_chart', {
    name: 'bar-grouped',
    description: 'the chart "bar-grouped"',
    kind: 'bar',
    box,
  });
  assert.ok(first.ok && String(first.result).includes('box was not used'));
  assert.ok(asked > 0);
  const n = asked;
  const panelId = project.panels[0].id;
  await tools.call('locate_chart', {
    name: 'bar-grouped',
    description: 'the chart "bar-grouped"',
    kind: 'bar',
    box,
    panelId,
  });
  assert.equal(asked, n);
});

// The panels move with the page when the user changes the resolution during a run; the numbered ticks must too.
test('decision tools: numbered ticks still name the same ticks after a re-render', async () => {
  const { img, truth } = loadChartFixture<TruthPlot>('bar-simple');
  const { ws, api, project } = fakeWorkspace(img, 'plot');
  const page = ws.app.pages.get(1)!;
  page.scale = 1;
  const frames = new Map<string, RenderedView['frame']>();
  const tools = createChartDecisionTools('plot', ws, api, {
    renderView: fakeRenderView(img, frames, []),
    decide: simulatedJev([truth], { jitter: 0, seed: 1 }, frames),
    usage: newUsage(),
    kinds: ['bar'],
  });
  await tools.call('locate_chart', { name: 'bar-simple', description: 'the chart "bar-simple"', kind: 'bar' });
  const calibrate = async () => {
    const ticks = [
      { label: 'y1', value: 100 },
      { label: 'y6', value: 0 },
    ];
    const r = await tools.call('set_axis_ticks', { axis: 'value', ticks });
    assert.ok(r.ok, r.error);
    return project.panels[0].plot.value.points.map(({ x, y }) => ({ x, y }));
  };
  const before = await calibrate();
  page.scale = 2;
  assert.deepEqual(
    await calibrate(),
    before.map((p) => ({ x: 2 * p.x, y: 2 * p.y })),
  );
});

test('decision tools: a pause goes back to the page of the run', async () => {
  const { img, truth } = loadChartFixture<TruthPlot>('bar-simple');
  const { ws, api } = fakeWorkspace(img, 'plot');
  const frames = new Map<string, RenderedView['frame']>();
  const tools = createChartDecisionTools('plot', ws, api, {
    renderView: fakeRenderView(img, frames, []),
    decide: simulatedJev([truth], { jitter: 0, seed: 1 }, frames),
    usage: newUsage(),
    stay: async () => {
      throw new Error('re-rendered');
    },
    kinds: ['bar'],
  });
  const r = await tools.call('locate_chart', { name: 'a', description: 'the chart "bar-simple"', kind: 'bar' });
  assert.deepEqual(r, { ok: false, error: 're-rendered' });
});

test('decision tools: an axis takes more than 16 numbered ticks', async () => {
  const { img, truth } = loadChartFixture<TruthPlot>('bar-simple');
  const { ws, api, project } = fakeWorkspace(img, 'plot');
  const frames = new Map<string, RenderedView['frame']>();
  const tools = createChartDecisionTools('plot', ws, api, {
    renderView: fakeRenderView(img, frames, []),
    decide: simulatedJev([truth], { jitter: 0, seed: 1 }, frames),
    usage: newUsage(),
    kinds: ['bar'],
  });
  await tools.call('locate_chart', { name: 'a', description: 'the chart "bar-simple"', kind: 'bar' });
  // The fixture has six: each three times.
  const ticks = [0, 1, 2].flatMap(() => [100, 80, 60, 40, 20, 0].map((value, i) => ({ label: `y${i + 1}`, value })));
  const r = await tools.call('set_axis_ticks', { axis: 'value', ticks });
  assert.ok(r.ok, r.error);
  assert.equal(project.panels[0].plot.value.points.length, 18);
});
