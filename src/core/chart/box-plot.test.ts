// Box plots from one rough box per element: the snapped statistics match the fixtures' truth.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { boxPlotPoints } from './box-plot.ts';
import { loadChartFixture } from './chart-fixtures.ts';
import { snapChartPoint } from './snap-point.ts';

interface Chart {
  boxes: { page: { center: number; halfWidth: number; q: number[] } }[];
}

for (const f of ['box', 'box-hollow'])
  test(`boxPlotPoints: ${f}`, () => {
    const { img, truth } = loadChartFixture<Chart>(f);
    for (const jitter of [0, 4, -4, 8, -8]) {
      for (const b of truth.boxes) {
        const { center, halfWidth, q } = b.page;
        const box = {
          x0: center - halfWidth + jitter,
          x1: center + halfWidth - jitter / 2,
          y0: q[4] - 3 - jitter,
          y1: q[0] + 3 + jitter / 2,
        };
        const r = boxPlotPoints(img, box, 'y');
        assert.ok(r, `${f}: no box found`);
        const snap = (p: { x: number; y: number }, role: 'bar-end' | 'line' | 'error-end', rgb = r.fill) =>
          snapChartPoint(img, p, { rgb, role, valueDir: 'y', reach: 12 })?.point.y ?? Number.NaN;
        const got = [
          snap(r.ends[1], 'error-end', null),
          snap(r.edges[1], 'bar-end'),
          r.median ? snap(r.median, 'line', null) : Number.NaN,
          snap(r.edges[0], 'bar-end'),
          snap(r.ends[0], 'error-end', null),
        ];
        got.forEach((y, i) => assert.ok(Math.abs(y - q[i]) < 0.3, `${f} jitter ${jitter} stat ${i}: ${y} vs ${q[i]}`));
      }
    }
  });
