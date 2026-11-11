// @vitest-environment jsdom
// Plot and Polar decision tools on the chart fixtures, with a simulated decision model (testing/chart-harness.ts):
// three jitters of its boxes per chart. Target (user, 2026-11-11): every value within 0.1% of the tick range
// (bars, boxes) or 0.1 percentage points (pies, donuts).
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { loadChartFixture } from '../core/chart/chart-fixtures.ts';
import { runChart, type TruthChart, type TruthPie, type TruthPlot } from '../testing/chart-harness.ts';

const BARS = ['bar-simple', 'bar-grouped', 'bar-hollow', 'bar-horizontal', 'bar-log', 'box', 'box-hollow'];
const PIES = ['pie', 'donut', 'pie-start-east-ccw'];
// Still above the target (Phase 6 work list); test.fails turns red once one passes, so it moves out of here.
const OPEN = new Set(['bar-grouped', 'box', 'box-hollow', 'pie-start-east-ccw', 'page-1', 'page-2', 'page-4']);
const JITTERS = [
  { jitter: 0, seed: 1 },
  { jitter: 6, seed: 2 },
  { jitter: 12, seed: 3 },
];

for (const name of [...BARS, ...PIES]) {
  (OPEN.has(name) ? test.fails : test)(`decision tools: ${name}`, async () => {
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
    }
  });
}

// Composite pages: each bar or pie chart located among three neighbours.
for (const page of ['page-1', 'page-2', 'page-3', 'page-4']) {
  (OPEN.has(page) ? test.fails : test)(`decision tools on ${page}`, async () => {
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
