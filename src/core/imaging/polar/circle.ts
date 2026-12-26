// The circle of a pie, donut or polar plot (pure): `refineCircle` snaps a rough center (and radius) onto the outer
// edge by casting rays and fitting a circle that ignores labels and leader lines; `findRings` splits a nested donut
// into its rings. Also the sampling helpers the other polar modules share. Pixel (x, y) covers [x, x + 1) ×
// [y, y + 1) of the page, as canvas drawing (and tests/helpers/chart-paint.ts) has it, so its center is (x + .5, y + .5).

import { onWhite, readPixel } from 'colormeris';
import type { PixelImage, Point, Rgb } from '@/shared/types/index.ts';
import { background } from '../locate/helpers.ts';

/** The page color at a page point, bilinear between pixel centers (transparency over white), clamped at the edges. */
export function sampleRgb(img: PixelImage, x: number, y: number): Rgb {
  const fx = x - 0.5;
  const fy = y - 0.5;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const W = img.width - 1;
  const H = img.height - 1;
  const xa = Math.min(W, Math.max(0, ix));
  const xb = Math.min(W, Math.max(0, ix + 1));
  const ya = Math.min(H, Math.max(0, iy));
  const yb = Math.min(H, Math.max(0, iy + 1));
  const d = img.data;
  const out: Rgb = [0, 0, 0];
  const add = (px: number, py: number, w: number) => {
    if (!w) return;
    const i = (py * img.width + px) * 4;
    const a = d[i + 3] / 255;
    for (let c = 0; c < 3; c++) out[c] += w * (a < 1 ? onWhite(d[i + c], a) : d[i + c]);
  };
  add(xa, ya, (1 - tx) * (1 - ty));
  add(xb, ya, tx * (1 - ty));
  add(xa, yb, (1 - tx) * ty);
  add(xb, yb, tx * ty);
  return out;
}

/** Largest channel difference between two colors: how far a pixel is from the page. */
export const channelGap = (a: Rgb, b: Rgb) =>
  Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

/**
 * The page color around a circle of radius r at c: the most common color on three circles just outside it (6–30%
 * larger), or on the border of a window that size when those leave the image too often. The circles stay on the
 * card a chart is drawn on where a window's border can reach a gray frame around it (donut-10: the frame won, so
 * the white card read as ink and the fit took the card's edge for the circle).
 */
export function pageColor(img: PixelImage, c: Point, r: number): Rgb {
  const bins = new Map<number, { n: number; sum: number[] }>();
  let tried = 0;
  for (const R of [r * 1.06 + 3, r * 1.18 + 4, r * 1.3 + 6]) {
    const n = Math.max(32, Math.min(1200, Math.round((2 * Math.PI * R) / 3)));
    for (let i = 0; i < n; i++) {
      tried++;
      const x = Math.floor(c.x + R * Math.cos((i * 2 * Math.PI) / n));
      const y = Math.floor(c.y + R * Math.sin((i * 2 * Math.PI) / n));
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
      const rgb = readPixel(img, x, y);
      const key = ((rgb[0] >> 4) << 8) | ((rgb[1] >> 4) << 4) | (rgb[2] >> 4);
      const b = bins.get(key) || { n: 0, sum: [0, 0, 0] };
      b.n++;
      rgb.forEach((v, k) => (b.sum[k] += v));
      bins.set(key, b);
    }
  }
  let best: { n: number; sum: number[] } | null = null;
  for (const b of bins.values()) if (!best || b.n > best.n) best = b;
  // Enough of the circles on the image, and one color clearly the most common there.
  if (best && best.n >= Math.max(24, 0.25 * tried)) return best.sum.map((v) => v / best.n) as Rgb;
  const R = r * 1.3 + 6;
  const x0 = Math.max(0, Math.floor(c.x - R));
  const y0 = Math.max(0, Math.floor(c.y - R));
  const x1 = Math.min(img.width, Math.ceil(c.x + R));
  const y1 = Math.min(img.height, Math.ceil(c.y + R));
  return background(img, x0, y0, x1, y1);
}

// Channel gap from the page that counts as ink: well above JPEG noise, below pale pastel slices (#ffffcc is 51).
const INK = 20;
// Step along rays, px.
const STEP = 0.5;

interface Edge {
  /** Distance from the ray's origin, px (the half-level crossing of the ink profile). */
  d: number;
  /** Ink → page (true) or page → ink (false). */
  out: boolean;
}

// How far a ray from c at `angle` can go before it leaves the image.
function reach(img: PixelImage, c: Point, angle: number, dMax: number) {
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  let d = dMax;
  if (ux > 1e-9) d = Math.min(d, (img.width - c.x) / ux);
  if (ux < -1e-9) d = Math.min(d, -c.x / ux);
  if (uy > 1e-9) d = Math.min(d, (img.height - c.y) / uy);
  if (uy < -1e-9) d = Math.min(d, -c.y / uy);
  return Math.max(0, d);
}

/** The ink profile along a ray (channel gap from the page every STEP px) and its ink/page edges, subpixel. */
function rayEdges(img: PixelImage, c: Point, angle: number, dMax: number, bg: Rgb) {
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const n = Math.floor(reach(img, c, angle, dMax) / STEP);
  const s = new Float32Array(n + 1);
  for (let k = 0; k <= n; k++) s[k] = channelGap(sampleRgb(img, c.x + k * STEP * ux, c.y + k * STEP * uy), bg);
  const edges: Edge[] = [];
  for (let k = 1; k <= n; k++) {
    const wasInk = s[k - 1] > INK;
    if (wasInk === s[k] > INK) continue;
    // The edge sits where the profile crosses half the ink level next to it: an anti-aliased edge is a linear
    // blend, so this is the boundary itself, also for pale inks that barely pass INK.
    const lo = Math.max(0, k - 6);
    const hi = Math.min(n, k + 5);
    let level = 0;
    if (wasInk) for (let j = lo; j < k; j++) level = Math.max(level, s[j]);
    else for (let j = k; j <= hi; j++) level = Math.max(level, s[j]);
    const h = level / 2;
    let d = (k - 0.5) * STEP;
    let best = Number.POSITIVE_INFINITY;
    for (let j = lo; j < hi; j++) {
      const crosses = wasInk ? s[j] >= h && s[j + 1] < h : s[j] < h && s[j + 1] >= h;
      if (!crosses || Math.abs(j - (k - 1)) >= best) continue;
      best = Math.abs(j - (k - 1));
      d = (j + (s[j] - h) / (s[j] - s[j + 1])) * STEP;
    }
    edges.push({ d, out: wasInk });
  }
  return { edges, profile: s, startsInk: n >= 0 && s[0] > INK };
}

interface Fit {
  cx: number;
  cy: number;
  r: number;
}

// Kåsa's algebraic circle fit: least squares of x² + y² + Dx + Ey + F over the points.
function kasa(pts: Point[]): Fit | null {
  if (pts.length < 3) return null;
  // Centered on the points' mean for a well-conditioned system.
  const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  let sxz = 0;
  let syz = 0;
  let sz = 0;
  for (const p of pts) {
    const x = p.x - mx;
    const y = p.y - my;
    const z = x * x + y * y;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
    sxz += x * z;
    syz += y * z;
    sz += z;
  }
  // With centered coordinates Σx = Σy = 0, so D, E come from a 2 × 2 system and F = −Σz / n.
  const det = sxx * syy - sxy * sxy;
  if (Math.abs(det) < 1e-9) return null;
  const D = -(sxz * syy - syz * sxy) / det;
  const E = -(syz * sxx - sxz * sxy) / det;
  const F = -sz / pts.length;
  const cx = -D / 2;
  const cy = -E / 2;
  const r2 = cx * cx + cy * cy - F;
  if (!(r2 > 0)) return null;
  return { cx: cx + mx, cy: cy + my, r: Math.sqrt(r2) };
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** A circle through the points that drops outliers: from those near the median distance to `around`, then by MAD. */
function robustCircle(pts: Point[], around: Point) {
  const d0 = pts.map((p) => Math.hypot(p.x - around.x, p.y - around.y));
  const m0 = median(d0);
  let keep = pts.filter((_, i) => Math.abs(d0[i] - m0) < Math.max(3, 0.15 * m0));
  let fit: Fit | null = null;
  for (let it = 0; it < 8; it++) {
    fit = kasa(keep);
    if (!fit) return null;
    const f = fit;
    const res = pts.map((p) => Math.abs(Math.hypot(p.x - f.cx, p.y - f.cy) - f.r));
    const resKept = keep.map((p) => Math.abs(Math.hypot(p.x - f.cx, p.y - f.cy) - f.r));
    const thr = Math.max(1, 3 * 1.4826 * median(resKept));
    const next = pts.filter((_, i) => res[i] <= thr);
    if (next.length === keep.length && next.every((p, i) => p === keep[i])) break;
    keep = next;
  }
  if (!fit || keep.length < 8) return null;
  const f = fit;
  const residual = Math.sqrt(
    keep.reduce((s, p) => s + (Math.hypot(p.x - f.cx, p.y - f.cy) - f.r) ** 2, 0) / keep.length,
  );
  return { ...f, residual, inliers: keep.length };
}

const RAYS = 72;
// Page after a pie's edge that ends the first look for its radius (without a guessed radius), px.
const CLEAR = 10;

/**
 * Snaps a rough center (and radius) onto a pie's, donut's or polar plot's outer circle. 72 rays from the guess each
 * give their last ink → page edge within 1.5 r, or with a given r their edge nearest it (with no r: the first edge
 * followed by 10 px of page sets r); a Kåsa fit with MAD outlier rejection drops rays that ran along a leader line
 * or into a label, and the rays are cast again from the fitted center, each taking its edge nearest the circle.
 * rIn is the donut hole's radius (the longest page run from the inner half along most rays), 0 for a pie. residual is the RMS distance of the kept edges from the circle.
 */
export function refineCircle(
  img: PixelImage,
  guess: { center: Point; r?: number },
): { center: Point; r: number; rIn: number; residual: number } | null {
  let c = guess.center;
  const far = Math.hypot(img.width, img.height);
  const bg = pageColor(img, c, guess.r ?? far);
  let r = guess.r ?? 0;
  if (!r) {
    const firsts: number[] = [];
    for (let i = 0; i < RAYS; i++) {
      const a = (i * 2 * Math.PI) / RAYS;
      const { edges } = rayEdges(img, c, a, far, bg);
      const end = reach(img, c, a, far);
      for (let k = 0; k < edges.length; k++) {
        const e = edges[k];
        const next = k + 1 < edges.length ? edges[k + 1].d : end;
        if (e.out && next - e.d >= CLEAR) {
          firsts.push(e.d);
          break;
        }
      }
    }
    if (firsts.length < RAYS / 3) return null;
    r = median(firsts);
  }
  if (!(r > 2)) return null;

  let fit: ReturnType<typeof robustCircle> = null;
  for (let pass = 0; pass < 3; pass++) {
    const pts: Point[] = [];
    const dMax = pass ? fit!.r * 1.25 : r * 1.5;
    for (let i = 0; i < RAYS; i++) {
      const a = ((i + 0.5 * pass) * 2 * Math.PI) / RAYS;
      const outs = rayEdges(img, c, a, dMax, bg).edges.filter((e) => e.out);
      if (!outs.length) continue;
      // First pass: the last edge (a donut's hole and nested rings lie inside it), or with a given radius the
      // edge nearest it (from a guess a third of the radius off, 1.5 r reaches legends, titles and the next chart).
      // Later: the edge nearest the fitted circle, so a ray that also crossed a label still gives the pie's edge.
      const want = pass ? fit!.r : guess.r;
      const e = want ? outs.reduce((b, x) => (Math.abs(x.d - want) < Math.abs(b.d - want) ? x : b)) : outs.at(-1)!;
      pts.push({ x: c.x + e.d * Math.cos(a), y: c.y + e.d * Math.sin(a) });
    }
    const next = robustCircle(pts, c);
    if (!next) return fit ? done(fit) : null;
    fit = next;
    c = { x: fit.cx, y: fit.cy };
  }
  return done(fit!);

  function done(f: NonNullable<ReturnType<typeof robustCircle>>) {
    const center = { x: f.cx, y: f.cy };
    return { center, r: f.r, rIn: holeRadius(img, center, f.r, bg), residual: f.residual };
  }
}

/**
 * A pie's or donut's circle from a rough center click and a click on its edge, for when refineCircle from the
 * center alone fails (text in a donut's hole stops its first look for the radius; a click a third of the radius off
 * takes in legends and titles). The edge click is on the circle, so seeds around the click (out to 50% of the
 * radius, each with its distance to the edge click as the radius) are fitted, each fit refitted from its own
 * center until it settles, and a fit counts only when it is clean, passes through the edge click and keeps its
 * center within 60% of the radius of the center click (testers' "a third off" clicks were 40–50% off). The first
 * that counts wins (seeds nearest the click first); null when none counts.
 */
export function circleFromEdge(
  img: PixelImage,
  click: Point,
  edge: Point,
): { center: Point; r: number; rIn: number; residual: number } | null {
  const r0 = Math.hypot(edge.x - click.x, edge.y - click.y);
  if (!(r0 > 2)) return null;
  const seeds: Point[] = [click];
  for (const f of [0.18, 0.35, 0.5])
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      seeds.push({ x: click.x + f * r0 * Math.cos(a), y: click.y + f * r0 * Math.sin(a) });
    }
  // A center click between the middle and the edge click makes r0 short: look further along the same line.
  const u = { x: (click.x - edge.x) / r0, y: (click.y - edge.y) / r0 };
  for (const f of [1.3, 1.7, 2.2]) seeds.push({ x: edge.x + f * r0 * u.x, y: edge.y + f * r0 * u.y });
  for (const s of seeds) {
    let fit = refineCircle(img, { center: s, r: Math.hypot(edge.x - s.x, edge.y - s.y) });
    for (let k = 0; k < 2 && fit; k++) {
      const next = refineCircle(img, { center: fit.center, r: fit.r });
      if (!next) break;
      const moved = Math.hypot(next.center.x - fit.center.x, next.center.y - fit.center.y);
      fit = next;
      if (moved < 0.5) break;
    }
    if (!fit) continue;
    // Stricter than a center snap: with seeds this far out, a loose fit (pie-13: 5.9 px on r 333) can hang on labels.
    const clean = fit.residual <= Math.max(1.5, 0.008 * fit.r);
    const onEdge =
      Math.abs(Math.hypot(edge.x - fit.center.x, edge.y - fit.center.y) - fit.r) <= Math.max(4, 0.05 * fit.r);
    const near = Math.hypot(click.x - fit.center.x, click.y - fit.center.y) <= 0.6 * fit.r;
    // Clean, through the edge click and near the center click pins one circle: the other seeds would only find
    // it again (each fit costs ~10–20 ms).
    if (clean && onEdge && near) return fit;
  }
  return null;
}

// A donut's hole: on each ray, the end of the longest page run (≥ 3 px) that starts in the inner half; 0 where
// there is none (a pie: the ray starts in ink and stays in it). Text in the hole breaks the page into short runs
// between glyphs and a long one from the text to the ring, so the longest run ends on the ring (donut-6's "Issues
// Raised 59": taking the first run that started in the inner quarter ended most rays at a glyph). A hole needs
// most rays to agree.
function holeRadius(img: PixelImage, c: Point, r: number, bg: Rgb) {
  const holes: number[] = [];
  for (let i = 0; i < RAYS; i++) {
    const a = ((i + 0.25) * 2 * Math.PI) / RAYS;
    const { edges, startsInk } = rayEdges(img, c, a, r * 0.98, bg);
    let start = startsInk ? null : 0;
    let hole = 0;
    let longest = 0;
    for (const e of edges) {
      if (e.out) start = e.d;
      else if (start !== null) {
        if (e.d - start >= 3 && start <= 0.5 * r && e.d - start > longest) {
          longest = e.d - start;
          hole = e.d;
        }
        start = null;
      }
    }
    holes.push(hole);
  }
  const m = median(holes);
  if (m < Math.max(3, 0.12 * r)) return 0;
  const near = holes.filter((h) => Math.abs(h - m) <= Math.max(2, 0.08 * m));
  if (near.length < 0.7 * RAYS) return 0;
  return near.reduce((s, h) => s + h, 0) / near.length;
}

/**
 * The rings of a nested donut (or the one ring of a pie or donut) around `center` out to rMax: circular boundaries
 * are radii where the color changes along most rays (slice boundaries are radial and change it along few), and the
 * stretches between them that are mostly ink are rings. A white gap between rings gives two boundaries; rings that
 * touch give one. An innermost r0 within a few px of the center (separators meeting there) is 0.
 */
export function findRings(img: PixelImage, center: Point, rMax: number): { r0: number; r1: number }[] {
  const bg = pageColor(img, center, rMax);
  const nRays = Math.max(90, Math.min(360, Math.round((2 * Math.PI * rMax) / 4)));
  const n = Math.floor(rMax / STEP);
  const inkShare = new Float32Array(n + 1);
  const change = new Float32Array(n + 1);
  const cols = new Float32Array((n + 1) * 3);
  for (let i = 0; i < nRays; i++) {
    const a = (i * 2 * Math.PI) / nRays;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    for (let k = 0; k <= n; k++) {
      const rgb = sampleRgb(img, center.x + k * STEP * ux, center.y + k * STEP * uy);
      cols.set(rgb, k * 3);
      if (channelGap(rgb, bg) > INK) inkShare[k]++;
    }
    // A change across 2 px (1 px each side), so an anti-aliased boundary counts once and fully.
    for (let k = 2; k + 2 <= n; k++) {
      const p = (k - 2) * 3;
      const q = (k + 2) * 3;
      const dist = Math.hypot(cols[p] - cols[q], cols[p + 1] - cols[q + 1], cols[p + 2] - cols[q + 2]);
      if (dist > 30) change[k]++;
    }
  }
  for (let k = 0; k <= n; k++) {
    inkShare[k] /= nRays;
    change[k] /= nRays;
  }
  // Boundaries: stretches where most rays change color, each at its change-weighted middle.
  const bounds: number[] = [];
  for (let k = 0; k <= n; k++) {
    if (change[k] < 0.5) continue;
    let j = k;
    while (j + 1 <= n && change[j + 1] >= 0.5) j++;
    let w = 0;
    let s = 0;
    for (let q = Math.max(0, k - 2); q <= Math.min(n, j + 2); q++) {
      w += change[q];
      s += change[q] * q;
    }
    bounds.push((s / w) * STEP);
    k = j;
  }
  const cuts = [0, ...bounds, rMax];
  const rings: { r0: number; r1: number }[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i];
    const b = cuts[i + 1];
    // Ink share inside the stretch, away from its anti-aliased ends.
    const k0 = Math.ceil((a + 1.5) / STEP);
    const k1 = Math.floor((b - 1.5) / STEP);
    if (k1 < k0) continue;
    let ink = 0;
    for (let k = k0; k <= k1; k++) ink += inkShare[k];
    if (ink / (k1 - k0 + 1) < 0.5) continue;
    rings.push({ r0: a, r1: b });
  }
  if (rings.length && rings[0].r0 < Math.max(3, 0.08 * rings[0].r1)) rings[0].r0 = 0;
  return rings;
}
