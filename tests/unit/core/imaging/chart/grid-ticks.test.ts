// Gridline ticks on a painted spreadsheet-style chart: light gray lines at known rows, bars drawn over them,
// dark label blocks to the left, no axis line or tick marks.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { findAxisTickLabels } from '@/core/imaging/chart/axis-find.ts';
import { findGridlines, labelRows, virtualAxis } from '@/core/imaging/chart/grid-ticks.ts';
import type { PixelImage } from '@/shared/types/index.ts';

function paint() {
  const width = 500;
  const height = 360;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const fill = (x0: number, y0: number, x1: number, y1: number, c: number[]) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set([c[0], c[1], c[2], 255], (y * width + x) * 4);
  };
  const rows = [50, 110, 170, 230, 290];
  for (const r of rows) {
    fill(100, r, 460, r + 1, [217, 217, 217]);
    fill(60, r - 5, 88, r + 6, [60, 60, 60]); // a label
  }
  // Bars over the lines (more than half the width at the lower rows).
  for (let i = 0; i < 8; i++) fill(110 + i * 44, 120 + i * 10, 148 + i * 44, 291, [80, 130, 200]);
  return { img: { width, height, data } as PixelImage, rows };
}

test('findGridlines: every line, bars over them or not, at its middle', () => {
  const { img, rows } = paint();
  const g = findGridlines(img, { x0: 100, y0: 50, x1: 460, y1: 291 }, 'y');
  assert.deepEqual(
    g.map((l) => l.pos),
    rows.map((r) => r + 0.5),
  );
  assert.ok(g.every((l) => Math.abs(l.from - 100) <= 1 && Math.abs(l.to - 460) <= 1));
});

test('virtual axis + gridlines give labelled ticks; labelRows finds label middles', () => {
  const { img, rows } = paint();
  const g = findGridlines(img, { x0: 100, y0: 50, x1: 460, y1: 291 }, 'y');
  const line = virtualAxis({ x0: 100, y0: 50, x1: 460, y1: 291 }, 'left');
  const labels = findAxisTickLabels(
    img,
    line,
    g.map((l) => ({ pos: l.pos, major: true })),
  );
  assert.equal(labels.length, rows.length);
  assert.ok(labels.every((l) => l.box && l.box.x0 >= 59 && l.box.x1 <= 89));
  const mids = labelRows(img, { side: 'left', at: 99, from: 40, to: 300, width: 0 });
  assert.deepEqual(
    mids,
    rows.map((r) => r + 0.5),
  );
});

test('findGridlines: a line on the first scanned row has a position', () => {
  const { img } = paint();
  const area = { x0: 100, y0: 54, x1: 460, y1: 150 }; // scanned from row 50, a gridline
  const g = findGridlines(img, area, 'y');
  assert.deepEqual(
    g.map((l) => l.pos),
    [50.5, 110.5],
  );
});
