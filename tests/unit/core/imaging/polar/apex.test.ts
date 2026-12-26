// The apex from slice boundaries: a center 1.5 px off comes back to the truth on the pie and donut fixtures.
import assert from 'node:assert/strict';
import { loadChartFixture } from '@tests/helpers/chart-fixtures.ts';
import { test } from 'vitest';
import { pieApex } from '@/core/imaging/polar/apex.ts';

interface Truth {
  polar: { center: { x: number; y: number }; radius: number; inner: number };
}

for (const f of ['pie', 'donut', 'pie-start-east-ccw'])
  test(`pieApex: ${f}`, () => {
    const { img, truth } = loadChartFixture<Truth>(f);
    const { center, radius, inner } = truth.polar;
    for (const [dx, dy] of [
      [1.5, 0],
      [0, -1.5],
      [-1, 1],
      [0, 0],
    ]) {
      const a = pieApex(img, { x: center.x + dx, y: center.y + dy }, radius, inner);
      assert.ok(a, `${f}: no apex`);
      const off = Math.hypot(a.center.x - center.x, a.center.y - center.y);
      assert.ok(off < 0.15, `${f} from (${dx}, ${dy}): ${off.toFixed(3)} px off`);
    }
  });
