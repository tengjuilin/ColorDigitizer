// The per-channel median color of a list of pixels: what a heatmap cell or a map bin reads. It runs for every
// cell on every frame of a corner drag, so it allocates nothing for the usual opaque pixels.

import { medianInPlace, onWhite } from 'colormeris';
import type { PixelImage, Rgb } from '@/shared/types/index.ts';

// Largest list kept between calls (256 KB); a cell with more pixels gets its own.
const KEEP = 1 << 16;
// Up to this many values an insertion sort is faster than counting levels (cells are mostly one color, which
// it passes over once).
const FEW = 48;
const kept = new Int32Array(KEEP);
const few = new Uint8Array(FEW);
const counts = new Uint32Array(256);

/** A list for `n` pixel offsets, reused by the next call. */
export const pixelBuffer = (n: number) => (n > KEEP ? new Int32Array(n) : kept);

/**
 * Per-channel median (as medianInPlace: the mean of the middle two of an even count) of the first `n` pixels
 * whose offsets in `data` are listed in `at`, transparency over white.
 */
export function medianColorAt(data: PixelImage['data'], at: Int32Array, n: number): Rgb {
  for (let i = 0; i < n; i++) if (data[at[i] + 3] !== 255) return blendedMedian(data, at, n);
  const median = n <= FEW ? medianOfFew : medianByCount;
  return [median(data, at, n, 0), median(data, at, n, 1), median(data, at, n, 2)];
}

// Transparent pixels blend to fractions, which levels cannot count.
function blendedMedian(data: PixelImage['data'], at: Int32Array, n: number): Rgb {
  const channel = (ch: number) => {
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = data[at[i] + 3] / 255;
      v[i] = a >= 1 ? data[at[i] + ch] : onWhite(data[at[i] + ch], a);
    }
    return medianInPlace(v);
  };
  return [channel(0), channel(1), channel(2)];
}

function medianOfFew(data: PixelImage['data'], at: Int32Array, n: number, ch: number) {
  for (let i = 0; i < n; i++) {
    const v = data[at[i] + ch];
    let j = i;
    for (; j > 0 && few[j - 1] > v; j--) few[j] = few[j - 1];
    few[j] = v;
  }
  const m = n >> 1;
  return n % 2 ? few[m] : (few[m - 1] + few[m]) / 2;
}

function medianByCount(data: PixelImage['data'], at: Int32Array, n: number, ch: number) {
  counts.fill(0);
  for (let i = 0; i < n; i++) counts[data[at[i] + ch]]++;
  // The value at place `m` of the sorted list, and the one before it.
  const m = n >> 1;
  let v = 0;
  let below = counts[0];
  while (below <= m) below += counts[++v];
  if (n % 2 || below - counts[v] < m) return v;
  let u = v - 1;
  while (!counts[u]) u--;
  return (u + v) / 2;
}
