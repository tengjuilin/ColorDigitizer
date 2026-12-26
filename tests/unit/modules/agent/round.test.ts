import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createPanel } from '@/core/project/project.ts';
import { plotResultJson } from '@/modules/agent/chart-json.ts';
import { roundValue } from '@/modules/agent/round.ts';
import { plotResult } from '@/modules/plot/plot-model.ts';

test('roundValue keeps 6 decimals, and 6 digits of small values', () => {
  assert.equal(roundValue(12.34567891), 12.345679);
  assert.equal(roundValue(-0.30000000000000004), -0.3);
  assert.equal(roundValue(3.2100000004e-8), 3.21e-8);
  assert.equal(roundValue(0), 0);
});

test('small plot values reach the agent, so a change of them makes its review stale', () => {
  const panel = createPanel('P', 1, 'plot');
  panel.plot.kind = 'bar';
  panel.plot.value.points = [
    { id: 'a', x: 0, y: 100, value: 0 },
    { id: 'b', x: 0, y: 0, value: 1e-7 },
  ];
  panel.plot.series.push({ id: 's', name: 'S', rgb: null });
  panel.plot.points.push({ id: 'p', seriesId: 's', x: 50, y: 40 });
  const { values } = plotResultJson(panel, plotResult(panel)) as { values: Record<string, number[][]> };
  assert.equal(values.s[0][1], 6e-8);
});
