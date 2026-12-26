// Reading pixels and the color of a cell, and the dot radius in centers mode.

import { deltaE76, medianInPlace, readPixel, rgbToLab } from 'colormeris';
import type { Grid, PixelImage, Rgb } from '@/shared/types/index.ts';
import { bilinear, gridPixelSize, outerCorners, sampleBounds } from './geometry.ts';
import { medianColorAt, pixelBuffer } from './median-color.ts';

export { readPixel } from 'colormeris';

// Per-channel median color over the central part of a cell (a circle keeps
// only the samples inside the inscribed ellipse). Sampling density is
// roughly one sample per image pixel. Corners are page coordinates, where pixel
// i covers [i, i + 1), so a sample is in pixel floor(p); rounding read half a
// pixel off, in the next cell when cells are 1–2.5 px. Same samples as
// readPixel at bilinear(u, v) − 0.5, inlined: this runs for every pixel of
// every cell.
export function sampleCell(img: PixelImage, grid: Grid, row: number, col: number, radius: number | null = null): Rgb {
  return cellSampler(img, grid)(row, col, radius);
}

// sampleCell for many cells of one grid, whose corners and size are measured once.
export function cellSampler(img: PixelImage, grid: Grid) {
  const c = outerCorners(grid);
  const size = gridPixelSize(c);
  const { width, height } = size;
  const { width: W, height: H, data } = img;
  const [tl, tr, br, bl] = c;
  return (row: number, col: number, radius: number | null = null): Rgb => {
    const { u0, u1, v0, v1 } = sampleBounds(grid, row, col, radius, size);
    const nu = Math.max(1, Math.ceil(width * (u1 - u0)));
    const nv = Math.max(1, Math.ceil(height * (v1 - v0)));
    const at = pixelBuffer(nu * nv);
    const circle = grid.shape === 'circle' && nu > 1 && nv > 1;
    let k = 0;
    for (let j = 0; j < nv; j++) {
      const fv = (j + 0.5) / nv;
      const v = v0 + fv * (v1 - v0);
      // Along a row of samples the bilinear map is linear in u: left + u * span.
      const lx = tl.x + v * (bl.x - tl.x);
      const ly = tl.y + v * (bl.y - tl.y);
      const sx = tr.x + v * (br.x - tr.x) - lx;
      const sy = tr.y + v * (br.y - tr.y) - ly;
      for (let i = 0; i < nu; i++) {
        const fu = (i + 0.5) / nu;
        if (circle && (2 * fu - 1) ** 2 + (2 * fv - 1) ** 2 > 1) continue;
        const u = u0 + fu * (u1 - u0);
        const xi = Math.min(W - 1, Math.max(0, Math.floor(lx + u * sx)));
        const yi = Math.min(H - 1, Math.max(0, Math.floor(ly + u * sy)));
        at[k++] = (yi * W + xi) * 4;
      }
    }
    return medianColorAt(data, at, k);
  };
}

// ---- Dot radius (centers mode) ---------------------------------------------

const DOT_RAYS = 16;
// A cell whose center is this close (ΔE76) to the background has no dot.
const DOT_MIN_CONTRAST = 10;
const DOT_MIN_RADIUS = 1.5;

function medianColor(colors: Rgb[]) {
  return [0, 1, 2].map((ch) => medianInPlace(Float64Array.from(colors, (c) => c[ch])));
}

// Radius in image pixels of the dot centered in a cell, or null when the cell
// has no dot. The background is read at the cell's corners (between dots);
// rays from the center stop where the color leaves the dot, about halfway
// between dot and background, and the radius is their median length.
export function dotRadius(img: PixelImage, grid: Grid, row: number, col: number) {
  return dotMeasurer(img, grid)(row, col);
}

// dotRadius for many cells of one grid, whose corners and size are measured once.
export function dotMeasurer(img: PixelImage, grid: Grid) {
  const c = outerCorners(grid);
  const { width, height } = gridPixelSize(c);
  const maxR = Math.min(width / grid.cols, height / grid.rows) / 2;
  const rays = Array.from({ length: DOT_RAYS }, (_, i) => {
    const a = (i / DOT_RAYS) * 2 * Math.PI;
    return { ux: Math.cos(a), uy: Math.sin(a) };
  });
  return (row: number, col: number): number | null => {
    const center = bilinear(c, (col + 0.5) / grid.cols, (row + 0.5) / grid.rows);
    const near: Rgb[] = [];
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) near.push(readPixel(img, center.x + dx, center.y + dy));
    const dot = rgbToLab(medianColor(near));
    const cornersRgb = [
      [col, row],
      [col + 1, row],
      [col + 1, row + 1],
      [col, row + 1],
    ].map(([i, j]) => {
      const p = bilinear(c, i / grid.cols, j / grid.rows);
      return readPixel(img, p.x, p.y);
    });
    const contrast = deltaE76(dot, rgbToLab(medianColor(cornersRgb)));
    if (contrast < DOT_MIN_CONTRAST) return null;
    const limit = Math.max(12, contrast / 2);
    const lengths = new Float64Array(DOT_RAYS);
    rays.forEach(({ ux, uy }, i) => {
      let s = 0.5;
      while (s < maxR && deltaE76(dot, rgbToLab(readPixel(img, center.x + s * ux, center.y + s * uy))) <= limit)
        s += 0.5;
      lengths[i] = Math.min(s, maxR);
    });
    const r = medianInPlace(lengths);
    return r >= DOT_MIN_RADIUS ? r : null;
  };
}
