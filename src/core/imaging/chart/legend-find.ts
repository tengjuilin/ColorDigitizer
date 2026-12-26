// Legend swatches from pixels: real Jev boxes a legend's few-px swatches badly (bar-4: on a bar, or on the
// page beside the legend), so the swatch of each bar color is found as a small solid patch of that color
// away from the bars, and the swatches are read in legend order.

import type { Box, PixelImage, Rgb } from '@/shared/types/index.ts';
import { clamp } from '../locate/helpers.ts';

export interface FoundSwatch {
  rgb: Rgb;
  box: Box;
}

const far = (a: ArrayLike<number>, i: number, c: Rgb) =>
  Math.abs(a[i] - c[0]) + Math.abs(a[i + 1] - c[1]) + Math.abs(a[i + 2] - c[2]);

/**
 * One swatch per color in `colors` (the bars' fills), searched over `box`: connected patches of that color
 * (RGB distance ≤ 40) at least 4 px each way and at most `maxSide` px, filling at least 70% of their bounding
 * box, that overlap none of the `bars` boxes (grown by 2 px), and of those the largest set of about one size in
 * one row or column with one patch per color. In reading order: rows (centers within a swatch's height) top to
 * bottom, then left to right. Colors without such a patch are left out.
 */
export function findSwatches(img: PixelImage, box: Box, colors: Rgb[], bars: Box[], maxSide: number): FoundSwatch[] {
  const x0 = clamp(Math.floor(box.x0), 0, img.width - 1);
  const y0 = clamp(Math.floor(box.y0), 0, img.height - 1);
  const x1 = clamp(Math.ceil(box.x1), x0 + 1, img.width);
  const y1 = clamp(Math.ceil(box.y1), y0 + 1, img.height);
  const W = x1 - x0;
  const H = y1 - y0;
  // Each pixel's color index (−1: none of them).
  const label = new Int16Array(W * H).fill(-1);
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 4;
      let best = -1;
      let bd = 41;
      colors.forEach((c, k) => {
        const d = far(img.data, i, c);
        if (d < bd) [best, bd] = [k, d];
      });
      label[(y - y0) * W + (x - x0)] = best;
    }
  const seen = new Uint8Array(W * H);
  const hitsBar = (b: Box) =>
    bars.some((r) => b.x0 < r.x1 + 2 && b.x1 > r.x0 - 2 && b.y0 < r.y1 + 2 && b.y1 > r.y0 - 2);
  const all: FoundSwatch[] = [];
  const stack: number[] = [];
  for (let s = 0; s < W * H; s++) {
    if (seen[s] || label[s] < 0) continue;
    const k = label[s];
    let [bx0, by0, bx1, by1, n] = [W, H, 0, 0, 0];
    seen[s] = 1;
    stack.push(s);
    while (stack.length) {
      const p = stack.pop()!;
      const px = p % W;
      const py = (p - px) / W;
      n++;
      bx0 = Math.min(bx0, px);
      by0 = Math.min(by0, py);
      bx1 = Math.max(bx1, px + 1);
      by1 = Math.max(by1, py + 1);
      for (const q of [px > 0 ? p - 1 : -1, px < W - 1 ? p + 1 : -1, py > 0 ? p - W : -1, py < H - 1 ? p + W : -1])
        if (q >= 0 && !seen[q] && label[q] === k) {
          seen[q] = 1;
          stack.push(q);
        }
    }
    const [w, h] = [bx1 - bx0, by1 - by0];
    if (w < 4 || h < 4 || w > maxSide || h > maxSide) continue;
    const solid = n / (w * h);
    if (solid < 0.7) continue;
    const b = { x0: x0 + bx0, y0: y0 + by0, x1: x0 + bx1, y1: y0 + by1 };
    if (hitsBar(b)) continue;
    all.push({ rgb: colors[k], box: b });
  }
  // The legend: the most colors among patches of about one size in one row or column, one per color (the one
  // nearest the patch the set is built around). A stray patch elsewhere (real bar-16: a 61 × 52 block in the
  // other panel) is left out.
  const size = (f: FoundSwatch) => [f.box.x1 - f.box.x0, f.box.y1 - f.box.y0];
  const cx = (f: FoundSwatch) => (f.box.x0 + f.box.x1) / 2;
  const cy = (f: FoundSwatch) => (f.box.y0 + f.box.y1) / 2;
  let found: FoundSwatch[] = [];
  for (const c of all) {
    const [w, h] = size(c);
    const like = all.filter((g) => {
      const [gw, gh] = size(g);
      if (Math.abs(gw - w) > 0.3 * w + 1 || Math.abs(gh - h) > 0.3 * h + 1) return false;
      return Math.abs(cy(g) - cy(c)) <= h / 2 || Math.abs(g.box.x0 - c.box.x0) <= w / 2;
    });
    const pick = new Map<Rgb, FoundSwatch>();
    for (const g of like) {
      const d = Math.hypot(cx(g) - cx(c), cy(g) - cy(c));
      const o = pick.get(g.rgb);
      if (!o || d < Math.hypot(cx(o) - cx(c), cy(o) - cy(c))) pick.set(g.rgb, g);
    }
    if (pick.size > found.length) found = [...pick.values()];
  }
  return found.sort((a, b) => {
    const h = Math.max(a.box.y1 - a.box.y0, b.box.y1 - b.box.y0);
    return Math.abs(cy(a) - cy(b)) <= h ? a.box.x0 - b.box.x0 : cy(a) - cy(b);
  });
}
