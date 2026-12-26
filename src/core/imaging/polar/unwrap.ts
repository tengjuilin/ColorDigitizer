// Polar plots read along their own axes (pure): `unwrapPolar` resamples the disc into a (θ, r) raster so the
// cartesian marker and line detectors (src/core/imaging/chart/) run on polar scatter and line plots; `detectRose` measures
// the wedges of a rose (wind rose, polar bar) per angular bin, `detectRadar` where a radar series crosses each
// spoke, and `findSpokes` the radial grid lines of a radar web. Page angles are radians from +x toward +y.

import { rgbToLab } from 'colormeris';
import type { PixelImage, Point } from '@/shared/types/index.ts';
import { normAngle, TAU } from './angles.ts';
import { channelGap, pageColor, sampleRgb } from './circle.ts';

/** A (θ, r) raster of a polar plot and the maps between it and the page. */
export interface Unwrapped {
  /** Columns are angles (x = θ / dTheta), rows radii (y = r, 1 px per row, row 0 at the center). */
  image: PixelImage;
  dTheta: number;
  /** The page point at page angle theta and distance r from the center. */
  toPage(theta: number, r: number): Point;
  /** The page angle (in [0, 2π)) and distance from the center of a page point. */
  fromPage(p: Point): { theta: number; r: number };
  /** A raster point (raster pixel (j, i) covers [j, j + 1) × [i, i + 1)) on the page. */
  rasterToPage(p: Point): Point;
  /** A page point in raster coordinates (x in [0, 2π / dTheta)). */
  pageToRaster(p: Point): Point;
}

/**
 * Resamples the disc of radius rMax around `center` into a raster with one column per dTheta (default: 1 px of arc
 * at rMax, rounded so the columns tile the full turn) and one row per px of radius, bilinear. `overlap` (radians,
 * default 0) repeats the first columns past 2π, so a marker that straddles angle 0 is whole once (and found twice).
 */
export function unwrapPolar(
  img: PixelImage,
  center: Point,
  rMax: number,
  opts: { dTheta?: number; overlap?: number } = {},
): Unwrapped {
  const n = Math.max(8, Math.round(TAU / (opts.dTheta ?? 1 / Math.max(1, rMax))));
  const dTheta = TAU / n;
  const W = n + Math.ceil((opts.overlap ?? 0) / dTheta);
  const H = Math.max(1, Math.ceil(rMax));
  const data = new Uint8ClampedArray(W * H * 4);
  for (let j = 0; j < W; j++) {
    const t = (j + 0.5) * dTheta;
    const ux = Math.cos(t);
    const uy = Math.sin(t);
    for (let i = 0; i < H; i++) {
      const r = i + 0.5;
      const rgb = sampleRgb(img, center.x + r * ux, center.y + r * uy);
      const k = (i * W + j) * 4;
      data[k] = rgb[0];
      data[k + 1] = rgb[1];
      data[k + 2] = rgb[2];
      data[k + 3] = 255;
    }
  }
  const toPage = (theta: number, r: number) => ({
    x: center.x + r * Math.cos(theta),
    y: center.y + r * Math.sin(theta),
  });
  const fromPage = (p: Point) => ({
    theta: normAngle(Math.atan2(p.y - center.y, p.x - center.x)),
    r: Math.hypot(p.x - center.x, p.y - center.y),
  });
  return {
    image: { width: W, height: H, data },
    dTheta,
    toPage,
    fromPage,
    rasterToPage: (p) => toPage(p.x * dTheta, p.y),
    pageToRaster: (p) => {
      const q = fromPage(p);
      return { x: q.theta / dTheta, y: q.r };
    },
  };
}

const STEP = 0.5;
// Channel gap from the page that counts as ink.
const INK = 20;
// Least chroma (CIELAB) of a colored bar when no mask is given: gray grid lines, frames and labels stay out.
const MIN_CHROMA = 12;

/** A pixel test in page pixel indexes (pixel (x, y) covers [x, x + 1) × [y, y + 1)). */
export type PixelMask = (x: number, y: number) => boolean;

// Runs of `on` samples along a ray from the center (distances in px), joining gaps up to `gap` px.
function rayRuns(center: Point, angle: number, dMax: number, on: (x: number, y: number) => boolean, gap: number) {
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const runs: [number, number][] = [];
  for (let d = 0; d <= dMax; d += STEP) {
    if (!on(center.x + d * ux, center.y + d * uy)) continue;
    const last = runs.at(-1);
    if (last && d - last[1] <= gap + STEP) last[1] = d;
    else runs.push([d, d]);
  }
  return runs;
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// How far rays may go: rMax when given, else to the image's far corner.
const farReach = (img: PixelImage, c: Point) =>
  Math.max(
    Math.hypot(c.x, c.y),
    Math.hypot(img.width - c.x, c.y),
    Math.hypot(c.x, img.height - c.y),
    Math.hypot(img.width - c.x, img.height - c.y),
  );

const inImage = (img: PixelImage, x: number, y: number) => x >= 0 && y >= 0 && x < img.width && y < img.height;

/**
 * The wedge of each angular bin of a rose (spokes are the bins' middle page angles, binWidth their width in
 * radians): five rays across the middle 60% of the bin take their outermost run of `mask` pixels at least 3 px long
 * (gaps up to 2 px, such as grid lines drawn over a bar, are joined), and the bin gets the medians of the runs'
 * ends: r1 its outer radius, r0 its inner one (0 unless stacked under another series). Without a mask, ink is
 * colored pixels away from the page color, so gray grid circles and labels are skipped (pass a mask for gray bars).
 * null for a bin with no wedge.
 */
export function detectRose(
  img: PixelImage,
  center: Point,
  spokes: number[],
  binWidth: number,
  mask?: PixelMask,
  rMax?: number,
): ({ angle: number; r0: number; r1: number } | null)[] {
  const dMax = rMax ?? farReach(img, center);
  let on: (x: number, y: number) => boolean;
  if (mask) on = (x, y) => inImage(img, x, y) && mask(Math.floor(x), Math.floor(y));
  else {
    const bg = pageColor(img, center, dMax);
    on = (x, y) => {
      if (!inImage(img, x, y)) return false;
      const rgb = sampleRgb(img, x, y);
      if (channelGap(rgb, bg) <= INK) return false;
      const lab = rgbToLab(rgb);
      return Math.hypot(lab[1], lab[2]) >= MIN_CHROMA;
    };
  }
  return spokes.map((angle) => {
    const r0s: number[] = [];
    const r1s: number[] = [];
    for (const f of [-0.3, -0.15, 0, 0.15, 0.3]) {
      const runs = rayRuns(center, angle + f * binWidth, dMax, on, 2).filter(([a, b]) => b - a >= 3);
      const last = runs.at(-1);
      if (!last) continue;
      r0s.push(last[0]);
      // The run's last sample is inside; the edge is on average half a step past it.
      r1s.push(last[1] + STEP / 2);
    }
    if (r1s.length < 3) return null;
    const r1 = median(r1s);
    const r0 = median(r0s);
    return { angle, r0: r0 < Math.max(2, 0.05 * r1) ? 0 : r0, r1 };
  });
}

// Longest run of a radar series' mask along a ray that is still a line (or a marker on it), px; a longer one that
// starts in the inner half is the series' fill, whose outer end is about half a stroke past the line's middle. (A
// ray crossing a steep edge at a shallow angle also gives a long run, but far from the center.)
const LINE_RUN = 10;

/**
 * Where a radar series (its `mask`) crosses each spoke within rMax. A polygon's vertex is where its two edges meet:
 * rays to each side of the spoke, clear of the vertex's blob (its stroke join or marker), cross each edge, and the
 * middle of a straight stroke's run along any crossing ray lies on its center line, so up to 4 such chord middles
 * per side give the edge's line (side rays start a sixth of the way to the cap, 45% of the way to the next spoke,
 * and step by that). Two edges meeting at 30°–150° give their crossing, projected on the spoke: exact for sharp
 * vertices, where the middle of the run along the spoke is pulled inward by the stroke's join. Otherwise the
 * middle of the outermost run along the spoke itself (a vertex nearly straight through, or a marker, is symmetric
 * about it), or where the side lines meet the spoke (a broken or anti-aliased stroke the spoke ray missed).
 * Filled series take each run's outer end less half a px. null where the series has no ink near the spoke.
 */
export function detectRadar(
  img: PixelImage,
  center: Point,
  spokeAngles: number[],
  mask: PixelMask,
  rMax: number,
): (number | null)[] {
  const on = (x: number, y: number) => inImage(img, x, y) && mask(Math.floor(x), Math.floor(y));
  const outermost = (angle: number) => rayRuns(center, angle, rMax, on, 1).at(-1) ?? null;
  const crossing = (angle: number) => {
    const last = outermost(angle);
    if (!last) return null;
    const filled = last[1] - last[0] > LINE_RUN && last[0] < 0.5 * last[1];
    return filled ? last[1] - 0.5 : (last[0] + last[1]) / 2;
  };
  const sorted = spokeAngles.map(normAngle).sort((a, b) => a - b);
  return spokeAngles.map((phi) => {
    const ux = Math.cos(phi);
    const uy = Math.sin(phi);
    const run = outermost(phi);
    const direct = run ? crossing(phi) : null;
    // Side rays stay within 45% of the way to the neighbouring spokes (the next vertex).
    const p = normAngle(phi);
    const gaps = sorted.map((s) => Math.abs(normAngle(s - p + Math.PI) - Math.PI)).filter((g) => g > 1e-6);
    const cap = 0.45 * (gaps.length ? Math.min(...gaps) : Math.PI);
    // First offset: past the vertex's blob (half its radial length, plus 2 px) when the spoke ray found it, and a
    // sixth of the way to the cap at least: chords far from the join lie on the straight edge, and the longer
    // baseline steadies the edge's line.
    const blob = run && direct ? (Math.min(LINE_RUN, run[1] - run[0]) / 2 + 2) / Math.max(direct, 1) : 0;
    const first = Math.max(blob, cap / 6, 0.5 * (Math.PI / 180));
    // (Up to 4 chords per side, k × first for k = 1…6 while within the cap.)
    const sides: { mx: number; my: number; ex: number; ey: number; t: number }[] = [];
    for (const side of [-1, 1]) {
      const pts: Point[] = [];
      for (let k = 1; k <= 6 && pts.length < 4 && k * first <= cap + 1e-9; k++) {
        const a = phi + side * k * first;
        const r = crossing(a);
        if (r !== null) pts.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
      }
      if (pts.length < 2) continue;
      // The edge's line through up to 4 chord middles (total least squares: each middle is off by up to half a
      // pixel, and extrapolating to the spoke magnifies that), then where it meets the spoke t (ux, uy).
      const mx = pts.reduce((q, v) => q + v.x, 0) / pts.length;
      const my = pts.reduce((q, v) => q + v.y, 0) / pts.length;
      let sxx = 0;
      let sxy = 0;
      let syy = 0;
      for (const v of pts) {
        sxx += (v.x - mx) ** 2;
        sxy += (v.x - mx) * (v.y - my);
        syy += (v.y - my) ** 2;
      }
      const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      const ex = Math.cos(th);
      const ey = Math.sin(th);
      // Where it meets the spoke t (ux, uy): m + s e = t u, crossed with e, gives t = (m × e) / (u × e).
      const det = ux * ey - uy * ex;
      const t = Math.abs(det) < 1e-6 ? Number.NaN : (mx * ey - my * ex) / det;
      sides.push({ mx, my, ex, ey, t });
    }
    // Two edges meeting at 30°–150° cross well: their crossing, projected on the spoke. A vertex nearly straight
    // through has no join to pull the spoke ray's run off its middle, and its edges cross badly.
    if (sides.length === 2) {
      const [a, b] = sides;
      const cross = a.ex * b.ey - a.ey * b.ex;
      if (Math.abs(cross) > 0.5) {
        const k = ((b.mx - a.mx) * b.ey - (b.my - a.my) * b.ex) / cross;
        const t = (a.mx + k * a.ex) * ux + (a.my + k * a.ey) * uy;
        if (t > 0 && t <= rMax) return t;
      }
    }
    if (direct !== null) return direct;
    const ts = sides.map((v) => v.t).filter((t) => t > 0 && t <= rMax);
    return ts.length ? ts.reduce((q, t) => q + t, 0) / ts.length : null;
  });
}

// Gap in lightness from the plot's background above which a gray pixel is part of a grid line.
const LINE_GAP = 20;

/**
 * Page angles (sorted, [0, 2π)) of straight radial grid lines around `center`, such as a radar web's spokes: angles
 * where gray pixels that differ from the plot's background (the most common color of the disc, so plots with a
 * tinted background and white grid lines work too) cover at least 60% of the radii from 20% to 95% of rMax. Grid
 * circles and series lines cross every angle at a few radii only. Each spoke's angle is the darkness-weighted middle
 * of its peak.
 */
export function findSpokes(img: PixelImage, center: Point, rMax: number): number[] {
  const N = Math.max(360, Math.round(TAU * rMax * 0.8));
  const ra = Math.max(1, 0.2 * rMax);
  const rb = 0.95 * rMax;
  const R = Math.max(1, Math.floor(rb - ra));
  const gray = new Float32Array(N * R);
  const light = new Float32Array(N * R);
  const counts = new Map<number, number>();
  for (let i = 0; i < N; i++) {
    const a = (i * TAU) / N;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    for (let k = 0; k < R; k++) {
      const r = ra + k;
      const rgb = sampleRgb(img, center.x + r * ux, center.y + r * uy);
      const neutral = Math.max(...rgb) - Math.min(...rgb) < 30;
      gray[i * R + k] = neutral ? 1 : 0;
      light[i * R + k] = (rgb[0] + rgb[1] + rgb[2]) / 3;
      const key = (rgb[0] >> 3) * 1024 + (rgb[1] >> 3) * 32 + (rgb[2] >> 3);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  let mode = 0;
  let best = -1;
  for (const [key, n] of counts) if (n > best) [best, mode] = [n, key];
  const bgLight = (((mode >> 10) & 31) * 8 + ((mode >> 5) & 31) * 8 + (mode & 31) * 8) / 3 + 4;
  const prof = new Float32Array(N);
  const cover = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let s = 0;
    let c = 0;
    for (let k = 0; k < R; k++) {
      // A 1 px line between two sampled angles is caught by the nearer one at every radius: take the strongest of
      // three neighbouring angles for the coverage.
      let g = 0;
      for (const di of [-1, 0, 1]) {
        const j = ((i + di + N) % N) * R + k;
        if (gray[j]) g = Math.max(g, Math.abs(light[j] - bgLight));
      }
      const own = gray[i * R + k] ? Math.abs(light[i * R + k] - bgLight) : 0;
      s += own;
      if (g > LINE_GAP) c++;
    }
    prof[i] = s / R;
    cover[i] = c / R;
  }
  const base = [...prof].sort((a, b) => a - b)[N >> 1];
  const out: number[] = [];
  for (let i = 0; i < N; i++) {
    const p = prof[i];
    if (cover[i] < 0.6 || p - base < 8) continue;
    if (p < prof[(i + N - 1) % N] || p <= prof[(i + 1) % N]) continue;
    let w = 0;
    let s = 0;
    for (let d = -2; d <= 2; d++) {
      const v = Math.max(0, prof[(i + d + N) % N] - base);
      w += v;
      s += v * d;
    }
    const a = normAngle(((i + s / w) * TAU) / N);
    // A flat-topped peak (a line on two samples) is found once.
    if (out.length && Math.abs(a - out.at(-1)!) < (3 * TAU) / N) continue;
    out.push(a);
  }
  if (out.length > 1 && out[0] + TAU - out.at(-1)! < (3 * TAU) / N) out.pop();
  return out.sort((p, q) => p - q);
}
