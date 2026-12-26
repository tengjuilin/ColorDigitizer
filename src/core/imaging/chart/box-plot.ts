// A box plot's five statistics from a rough box around one box-and-whiskers (pure): rough page points for the
// whisker ends, the box's two ends and the median line, which snapChartPoint then puts on the drawing exactly.
// One box per element is all the decision model has to give: its thin edges are hard to box, the whole is not.
//
//   boxPlotPoints(img, box, valueDir, reach?) → {ends: [lo, hi], edges: [lo, hi], median, fill} | null
//
// Positions are in chart coordinates (pixel i covers [i, i + 1)); "lo" is the smaller page coordinate, not the
// smaller value. The caller orders them by value.

import type { PixelImage, Point, Rgb } from '@/shared/types/index.ts';
import { background } from '../locate/helpers.ts';
import { sampleRgb } from '../polar/circle.ts';

export interface BoxPlotPoints {
  /** The whisker ends along the box's middle. */
  ends: [Point, Point];
  /** The box's two ends (quartiles), off the middle where a mean marker may sit. */
  edges: [Point, Point];
  /** On the median line, beside the middle. */
  median: Point | null;
  /** The box's fill, or null when it is the page's (hollow). */
  fill: Rgb | null;
}

const diff = (a: number[], b: number[]) =>
  Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
const lum = (c: number[]) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

// Thicker than half a frame line: the plot area starts at the line's middle.
const FRAME_INSET = 6;

/** Runs of `on` along a profile: [start, end] index pairs (end inclusive). */
function runs(on: boolean[]): [number, number][] {
  const out: [number, number][] = [];
  let s = -1;
  on.forEach((v, i) => {
    if (v && s < 0) s = i;
    if (!v && s >= 0) {
      out.push([s, i - 1]);
      s = -1;
    }
  });
  if (s >= 0) out.push([s, on.length - 1]);
  return out;
}

export function boxPlotPoints(
  img: PixelImage,
  box: { x0: number; y0: number; x1: number; y1: number },
  valueDir: 'x' | 'y',
  reach?: [number, number],
): BoxPlotPoints | null {
  const vert = valueDir === 'y';
  // Along the value direction: v; across it: a.
  const [a0, a1, v0, v1] = vert ? [box.x0, box.x1, box.y0, box.y1] : [box.y0, box.y1, box.x0, box.x1];
  // The whiskers are searched over `reach` (the plot area along the value axis) when given: the real decision
  // model often boxes only the body (fixture page-2: whiskers 60 px past its box).
  const pad = Math.max(6, 0.08 * (v1 - v0));
  const lo = Math.max(0, Math.floor(Math.min(v0 - pad, reach ? reach[0] : Number.POSITIVE_INFINITY)));
  const hi = Math.min(
    (vert ? img.height : img.width) - 1,
    Math.ceil(Math.max(v1 + pad, reach ? reach[1] : Number.NEGATIVE_INFINITY)),
  );
  const at = (a: number, v: number) => (vert ? sampleRgb(img, a, v) : sampleRgb(img, v, a));
  // The page: the commonest color along the sides of the rough box, over the whole search. One pixel at its start
  // read the plot area's frame or axis line, which `reach` begins on, and swapped ink and page. A few pixels in
  // from both ends, so that the window's short sides are not on a frame line either.
  const inset = Math.min(FRAME_INSET, Math.floor((hi - lo) / 4));
  const across: [number, number] = [Math.floor(a0 - 4), Math.ceil(a1 + 4)];
  const along: [number, number] = [lo + inset, hi + 1 - inset];
  const page = vert
    ? background(img, across[0], along[0], across[1], along[1])
    : background(img, along[0], across[0], along[1], across[1]);
  const profile = (a: number) => {
    const px: number[][] = [];
    for (let v = lo; v <= hi; v++) px.push(at(a, v));
    return px;
  };
  const inked = (px: number[][]) => px.map((c) => diff(c, page) > 30);

  // The box's middle across: the longest inked run across, through the rough box's middle along.
  const half = (a1 - a0) / 2;
  let mid = (a0 + a1) / 2;
  let bodyHalf = half;
  {
    const vm = (v0 + v1) / 2;
    const s = Math.floor(a0 - half * 0.3);
    const across: boolean[] = [];
    for (let a = s; a <= Math.ceil(a1 + half * 0.3); a++) across.push(diff(at(a, vm), page) > 30);
    const best = runs(across).sort((p, q) => q[1] - q[0] - (p[1] - p[0]))[0];
    // Only a run about as wide as the rough box is the body (not a mean marker or a hollow box's side).
    const w = best ? best[1] - best[0] + 1 : 0;
    if (w >= 1.2 * half && w <= 2.8 * half) {
      mid = s + (best[0] + best[1] + 1) / 2;
      bodyHalf = (best[1] - best[0] + 1) / 2;
    }
  }

  // The body: the longest inked run at 0.6 of the half width off the middle (past the whisker line and most caps).
  const offA = mid + 0.6 * bodyHalf;
  const side = profile(offA);
  // A filled box is one run; a hollow one is its outline and median line, so the body spans all of them.
  // Only inside the rough box: past it lie axis lines and neighbours.
  const sideRuns = runs(inked(side)).filter((r) => lo + r[1] + 1 > v0 && lo + r[0] < v1);
  if (!sideRuns.length) return null;
  const body: [number, number] = [sideRuns[0][0], sideRuns[sideRuns.length - 1][1]];
  if (body[1] - body[0] < 2) return null;
  const e0 = lo + body[0];
  const e1 = lo + body[1] + 1;

  // Fill: the body's inside, past its outline.
  const inner = side.slice(body[0] + 3, body[1] - 2);
  let fill: Rgb | null = null;
  if (inner.length) {
    const light = inner.filter((c) => lum(c) > 60);
    const pick = light.length >= inner.length / 2 ? light : inner;
    const med = (ch: number) => pick.map((c) => c[ch]).sort((x, y) => x - y)[pick.length >> 1];
    const f: Rgb = [med(0), med(1), med(2)];
    fill = diff(f, page) > 30 ? f : null;
  }

  // Median: the darkest stretch inside the body, away from its outline.
  let median: Point | null = null;
  {
    const ref = fill ?? page;
    let best = -1;
    let bestD = 40;
    for (let i = body[0] + 3; i <= body[1] - 3; i++) {
      const d = lum(ref) - lum(side[i]);
      if (d > bestD) [best, bestD] = [i, d];
    }
    if (best >= 0) {
      const v = lo + best + 0.5;
      median = vert ? { x: offA, y: v } : { x: v, y: offA };
    }
  }

  // The whisker line just past each end of the body pins the middle when the rough box was off across (a
  // hollow box gives no wide run to measure it from).
  {
    const found: number[] = [];
    for (const v of [e0 - 3, e1 + 2]) {
      const s = Math.floor(mid - 0.5 * bodyHalf);
      const row: boolean[] = [];
      for (let a = s; a <= Math.ceil(mid + 0.5 * bodyHalf); a++) row.push(diff(at(a, v), page) > 30);
      const thin = runs(row).filter((r) => r[1] - r[0] <= 4);
      if (thin.length === 1) found.push(s + (thin[0][0] + thin[0][1] + 1) / 2);
    }
    if (found.length) mid = found.reduce((x, y) => x + y, 0) / found.length;
  }

  // Whisker ends: the inked extent along the middle.
  // A thin whisker line may miss the middle by a pixel: ink on any of three columns counts.
  const strips = [-1.5, -0.5, 0.5, 1.5].map((d) => inked(profile(mid + d)));
  // A line running far across (an axis or grid line) is not a whisker.
  // Inked at nearly every sample across 5 half widths, beyond the box's own sides.
  const wide = (i: number) => {
    let n = 0;
    const ks = [-2.5, -2.2, -1.9, -1.6, -1.3, 1.3, 1.6, 1.9, 2.2, 2.5];
    for (const k of ks) if (diff(at(mid + k * bodyHalf, lo + i), page) > 30) n++;
    return n >= ks.length - 1;
  };
  const center = runs(strips[0].map((_, i) => strips.some((s) => s[i]) && !wide(i)));
  const reachBody = center.filter((r) => lo + r[1] + 1 >= e0 - 2 && lo + r[0] <= e1 + 2);
  const first = Math.min(...reachBody.map((r) => r[0]));
  const last = Math.max(...reachBody.map((r) => r[1]));
  const w0 = Number.isFinite(first) ? lo + first : e0;
  const w1 = Number.isFinite(last) ? lo + last + 1 : e1;

  const pt = (a: number, v: number): Point => (vert ? { x: a, y: v } : { x: v, y: a });
  return {
    ends: [pt(mid, w0 + 0.5), pt(mid, w1 - 0.5)],
    edges: [pt(offA, e0 + 0.5), pt(offA, e1 - 0.5)],
    median,
    fill,
  };
}
