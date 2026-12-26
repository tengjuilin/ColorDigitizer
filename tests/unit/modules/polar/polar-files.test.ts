import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createPanel } from '@/core/project/project.ts';
import { polarTable } from '@/modules/polar/polar-files.ts';
import type { PolarResult } from '@/shared/types/index.ts';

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
