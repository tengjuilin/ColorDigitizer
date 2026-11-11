// Test helper (Node only): loads a chart fixture from src/testing/fixtures/charts as a PixelImage plus its truth
// JSON. The fixtures are 8-bit RGB, non-interlaced PNGs written by scripts/make-charts.mjs, so this small
// decoder (zlib + PNG row filters) is all the tests need, with no PNG library and no color management: the
// pixels are exactly the canvas values the truth was measured on.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import type { PixelImage } from '../../types/index.ts';

// From the repo root (vitest's working directory): under jsdom, import.meta.url is not a file URL.
const dir = join(process.cwd(), 'src/testing/fixtures/charts');

/** Decodes an 8-bit RGB, RGBA or palette non-interlaced PNG (real figures converted with sips may be palettes). */
export function decodePng(buf: Buffer): PixelImage {
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  let palette: Buffer | null = null;
  let alpha: Buffer | null = null;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const [depth, color, , , interlace] = body.subarray(8, 13);
      if (depth !== 8 || interlace !== 0 || (color !== 2 && color !== 6 && color !== 3))
        throw new Error('unsupported PNG');
      channels = color === 2 ? 3 : color === 6 ? 4 : 1;
    } else if (type === 'PLTE') palette = body;
    else if (type === 'tRNS') alpha = body;
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rows = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const out = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? rows[out + i - channels] : 0;
      const b = y > 0 ? rows[out + i - stride] : 0;
      const c = y > 0 && i >= channels ? rows[out + i - stride - channels] : 0;
      let pred = 0;
      if (filter === 1) pred = a;
      else if (filter === 2) pred = b;
      else if (filter === 3) pred = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      rows[out + i] = (raw[src + i] + pred) & 255;
    }
  }
  const data = new Uint8ClampedArray(width * height * 4);
  if (channels === 1 && palette) {
    for (let i = 0; i < width * height; i++) {
      const k = rows[i];
      data[4 * i] = palette[3 * k];
      data[4 * i + 1] = palette[3 * k + 1];
      data[4 * i + 2] = palette[3 * k + 2];
      data[4 * i + 3] = alpha && k < alpha.length ? alpha[k] : 255;
    }
    return { width, height, data };
  }
  for (let i = 0, j = 0; i < width * height; i++, j += channels) {
    data[4 * i] = rows[j];
    data[4 * i + 1] = rows[j + 1];
    data[4 * i + 2] = rows[j + 2];
    data[4 * i + 3] = channels === 4 ? rows[j + 3] : 255;
  }
  return { width, height, data };
}

/** A chart fixture's image and its truth JSON (see the fixtures' README for the format). */
export function loadChartFixture<T = unknown>(name: string): { img: PixelImage; truth: T } {
  const img = decodePng(readFileSync(join(dir, `${name}.png`)));
  const truth = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as T;
  return { img, truth };
}
