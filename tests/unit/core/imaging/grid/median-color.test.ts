import assert from 'node:assert/strict';
import { medianInPlace, readPixel } from 'colormeris';
import { test } from 'vitest';
import { medianColorAt, pixelBuffer } from '@/core/imaging/grid.ts';

function seeded(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

// 400 random pixels in a row; `transparent` of them are not opaque.
function pixels(rand: () => number, levels: number, transparent: number) {
  const data = new Uint8ClampedArray(400 * 4);
  for (let i = 0; i < data.length; i++) data[i] = i % 4 < 3 ? Math.floor(rand() * levels) : 255;
  for (let k = 0; k < transparent; k++) data[Math.floor(rand() * 400) * 4 + 3] = Math.floor(rand() * 255);
  return { width: 400, height: 1, data };
}

test('medianColorAt gives the median of the colors readPixel reads, for few and many pixels', () => {
  const rand = seeded(5);
  for (const transparent of [0, 60])
    for (const levels of [2, 256])
      for (const n of [1, 2, 3, 4, 47, 48, 49, 50, 255, 400]) {
        const img = pixels(rand, levels, transparent);
        const xs = Array.from({ length: n }, () => Math.floor(rand() * 400));
        const at = pixelBuffer(n);
        xs.forEach((x, i) => (at[i] = x * 4));
        const want = [0, 1, 2].map((ch) => medianInPlace(Float64Array.from(xs, (x) => readPixel(img, x, 0)[ch])));
        assert.deepEqual(medianColorAt(img.data, at, n), want, `${n} pixels of ${levels} levels, ${transparent} clear`);
      }
});

test('pixelBuffer reuses one list, and gives a long one of its own', () => {
  assert.equal(pixelBuffer(10), pixelBuffer(1000));
  const long = pixelBuffer(1 << 20);
  assert.ok(long.length >= 1 << 20);
  assert.notEqual(pixelBuffer(1 << 20), long);
});
