// Box plots from one rough box per element: the snapped statistics match the fixtures' truth.
import assert from 'node:assert/strict';
import { loadChartFixture } from '@tests/helpers/chart-fixtures.ts';
import { fillRect, strokeRect } from '@tests/helpers/chart-paint.ts';
import { test } from 'vitest';
import { boxPlotPoints } from '@/core/imaging/chart/box-plot.ts';
import { snapChartPoint } from '@/core/imaging/chart/snap-point.ts';
import type { Box, PixelImage } from '@/shared/types/index.ts';

interface Chart {
  plotArea: Box;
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

// The real decision model often boxes only the body: with the plot area as reach, the whiskers are found anyway.
test('boxPlotPoints: whiskers past a body-only box, within the reach', () => {
  const { img, truth } = loadChartFixture<Chart>('box');
  for (const b of truth.boxes) {
    const { center, halfWidth, q } = b.page;
    const body = { x0: center - halfWidth, x1: center + halfWidth, y0: q[3] - 2, y1: q[1] + 2 };
    const r = boxPlotPoints(img, body, 'y', [40, img.height - 40]);
    assert.ok(r);
    assert.ok(
      Math.abs(r.ends[0].y - q[4]) < 2 && Math.abs(r.ends[1].y - q[0]) < 2,
      `${r.ends[0].y}–${r.ends[1].y} vs ${q[4]}–${q[0]}`,
    );
  }
});

/** The image with x and y swapped: vertical boxes become horizontal ones, the bottom axis line a left one… */
function transpose(img: PixelImage): PixelImage {
  const data = new Uint8ClampedArray(img.data.length);
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      data.set(img.data.subarray(i, i + 4), (x * img.height + y) * 4);
    }
  return { width: img.height, height: img.width, data };
}

// The plot area starts in the middle of the frame or axis line, so the search does too: the page color was read
// there, black, and ink and page were swapped (whiskers and quartiles up to half the axis off).
for (const f of ['box', 'box-hollow'])
  for (const [how, lines] of [
    ['a frame', 'frame'],
    ['a frame on a gray plot area', 'gray'],
    ['horizontal boxes and a left axis line', 'transposed'],
  ])
    test(`boxPlotPoints: ${f} with ${how}`, () => {
      const { img, truth } = loadChartFixture<Chart>(f);
      const area = truth.plotArea;
      let page: PixelImage = { ...img, data: new Uint8ClampedArray(img.data) };
      const flip = lines === 'transposed';
      if (lines === 'gray')
        // ggplot's look: a light gray plot area with white grid lines on the white page.
        for (let y = Math.ceil(area.y0); y < area.y1; y++)
          for (let x = Math.ceil(area.x0); x < area.x1; x++) {
            const i = (y * page.width + x) * 4;
            const grid = (y - Math.ceil(area.y0)) % 60 < 2;
            if (!grid && page.data.subarray(i, i + 3).every((v) => v === 255)) page.data.fill(235, i, i + 3);
          }
      if (flip) {
        // A line where the value axis starts, which the transposed fixture has only at the other end.
        fillRect(page, { ...area, y0: area.y0 - 1, y1: area.y0 + 1 }, [0, 0, 0]);
        page = transpose(page);
      } else strokeRect(page, area, 2, [0, 0, 0]);
      const dir = flip ? 'x' : 'y';
      for (const b of truth.boxes) {
        const { center, halfWidth, q } = b.page;
        const [a0, a1, v0, v1] = [center - halfWidth - 3, center + halfWidth + 2, q[4] - 4, q[0] + 3];
        const rough = flip ? { x0: v0, x1: v1, y0: a0, y1: a1 } : { x0: a0, x1: a1, y0: v0, y1: v1 };
        const r = boxPlotPoints(page, rough, dir, [area.y0, area.y1]);
        assert.ok(r?.median, 'no box found');
        const got = [r.ends[1], r.edges[1], r.median, r.edges[0], r.ends[0]].map((p) => p[dir]);
        got.forEach((v, i) => assert.ok(Math.abs(v - q[i]) < 2.5, `stat ${i}: ${v} vs ${q[i]}`));
        assert.equal(r.fill === null, f === 'box-hollow');
      }
    });
