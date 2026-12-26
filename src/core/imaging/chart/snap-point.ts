// Snapping a rough point on a chart (an LLM agent's guess, or a click) onto the element it means: the value end
// of a bar, the middle of a marker, the end of an error bar, or the middle of a line across it. Coordinates in
// and out are page coordinates where pixel i covers [i, i + 1), as in chart geometry and the fixtures' truth.
// Edges are measured to a fraction of a pixel from anti-aliasing: canvas blends an edge pixel linearly between
// the colors on its two sides, so a pixel's share of each color says where the edge crosses it. Each edge is
// measured on many lines across the element and the largest group that agrees wins, so an error bar, a dot or
// a cap drawn over a few of those lines does not move the answer.

import { deltaE76, rgbToLab } from 'colormeris';
import type { PixelImage, Point, Rgb } from '@/shared/types/index.ts';
import { background, clamp, mean } from '../locate/helpers.ts';

export type SnapRole = 'bar-end' | 'marker' | 'error-end' | 'line';

export interface SnapOptions {
  /** The element's color; null for black strokes or hollow (page-filled) bars and markers. */
  rgb: Rgb | null;
  role: SnapRole;
  /** The value axis' direction: 'y' for vertical bars and y error bars, 'x' for horizontal ones. */
  valueDir: 'x' | 'y';
  /** How far from `p` the element may be, px. */
  reach: number;
  /** A bar's end along the value direction in page pixels (−1: up or left), when known from the box around the
   * bar: the end that way is taken rather than the nearer one (a stacked bar's thin segment is shorter than the
   * rough point is off). */
  end?: 1 | -1;
}

export interface SnapResult {
  point: Point;
  /** Distance from the rough point, px. */
  moved: number;
  why: string;
}

// ΔE76 within which a pixel is the element's color (anti-aliased edge pixels are further).
const MATCH = 10;
// A color this close to the page (ΔE76) is not a fill: the element is hollow.
const PAGE_LIKE = 12;
// Strokes (outlines, error bars, axis lines) are this much darker than what they are drawn on.
const DARK = 60;
// Edge estimates on different lines across an element agree within this, px.
const AGREE = 0.4;
// Widest marker, px (a line or a bar is longer).
const MAX_MARKER = 28;
// Longest run across a line, px (longer is a steep stretch, a marker or a bar).
const MAX_LINE_RUN = 16;

type Px = (a: number, v: number) => Rgb | null;

const labCache = new Map<number, number[]>();
function lab(rgb: Rgb) {
  const key = (Math.round(rgb[0]) << 16) | (Math.round(rgb[1]) << 8) | Math.round(rgb[2]);
  let l = labCache.get(key);
  if (!l) {
    if (labCache.size > 1 << 16) labCache.clear();
    l = rgbToLab([rgb[0], rgb[1], rgb[2]]);
    labCache.set(key, l);
  }
  return l;
}
const dE = (a: Rgb, b: Rgb) => deltaE76(lab(a), lab(b));
const diff = (a: Rgb, b: Rgb) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

// How much of `to` a pixel holds on a mix from `from` to `to` (0..1), with the distance off that mix.
function share(p: Rgb, from: Rgb, to: Rgb) {
  const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const q = [p[0] - from[0], p[1] - from[1], p[2] - from[2]];
  const dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  if (dd < 1) return { k: 0, off: Math.hypot(q[0], q[1], q[2]), span: 0 };
  const t = (q[0] * d[0] + q[1] * d[1] + q[2] * d[2]) / dd;
  const off = Math.hypot(q[0] - t * d[0], q[1] - t * d[1], q[2] - t * d[2]);
  return { k: clamp(t, 0, 1), off, span: Math.sqrt(dd) };
}

// Pixels in an element's frame: a across the value direction, v along it (integer pixel indices).
function framed(img: PixelImage, valueDir: 'x' | 'y'): Px {
  const { width, height, data } = img;
  const read = (x: number, y: number): Rgb | null => {
    if (x < 0 || y < 0 || x >= width || y >= height) return null;
    const i = (y * width + x) * 4;
    const a = data[i + 3] / 255;
    if (a >= 1) return [data[i], data[i + 1], data[i + 2]];
    return [0, 1, 2].map((c) => 255 - a * (255 - data[i + c])) as Rgb;
  };
  return valueDir === 'y' ? (a, v) => read(a, v) : (a, v) => read(v, a);
}

// The page color around a point: the commonest color on a window's border; for a bar end, voted over three
// window sizes (a wide bar's fill can take most of a small window's border: real bar-2, upscaled 2.5×).
function pageAround(img: PixelImage, p: Point, r: number, wide = false): Rgb {
  const at = (r: number) => {
    const x0 = clamp(Math.floor(p.x - r), 0, img.width - 1);
    const y0 = clamp(Math.floor(p.y - r), 0, img.height - 1);
    const x1 = clamp(Math.ceil(p.x + r), x0 + 1, img.width);
    const y1 = clamp(Math.ceil(p.y + r), y0 + 1, img.height);
    return background(img, x0, y0, x1, y1) as Rgb;
  };
  // Only for bar ends: an error end inside a bar has the bar's fill around it as its page.
  if (!wide) return at(r);
  // The one at least two agree on (a gray plot panel inside a white page: the panel), else the lightest.
  // Not near-black, while another is lighter: window borders running along black outlines (real bar-22's
  // narrow bars) read the outline as the page.
  const voted = [at(r), at(2.5 * r), at(5 * r)];
  const light = voted.filter((c) => mean(c) >= 60);
  const all = light.length ? light : voted;
  const agree = all.find((c, i) => all.some((o, j) => j !== i && diff(c, o) < 12));
  return agree ?? all.reduce((b, c) => (mean(c) > mean(b) ? c : b));
}

/** The middle of the largest group of estimates that agree within AGREE px, and its size. */
export function agreeing(values: number[]): { value: number; n: number } | null {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  let best = { i: 0, j: 0 };
  for (let i = 0, j = 0; i < s.length; i++) {
    while (j + 1 < s.length && s[j + 1] - s[i] <= AGREE) j++;
    if (j - i > best.j - best.i) best = { i, j };
  }
  const group = s.slice(best.i, best.j + 1);
  return {
    value: group[Math.floor(group.length / 2)] * 0.5 + group[Math.ceil(group.length / 2) - 1] * 0.5,
    n: group.length,
  };
}

/**
 * Where an edge crosses a run of pixels `run` read outward (run[0] is the inside color, the last one is what
 * lies beyond), in run coordinates (pixel k covers [k, k + 1)). A stroke darker than both sides (an outline,
 * a cap) gives its middle: the centroid of each pixel's share of the stroke color. Without one, the edge
 * between the two colors: 1 + the inside color's share of the pixels after run[0]. Null when the run has no
 * edge (the same color throughout).
 */
export function runEdge(run: Rgb[], stroke: Rgb | null = null): number | null {
  return runStroke(run, stroke)?.at ?? null;
}

/** runEdge with the stroke's width (its summed coverage, px) when the edge is a stroke, else width 0. */
export function runStroke(run: Rgb[], stroke: Rgb | null = null): { at: number; width: number } | null {
  const n = run.length;
  if (n < 3) return null;
  const F = run[0];
  let m = 1;
  for (let k = 2; k < n; k++) if (mean(run[k]) < mean(run[m])) m = k;
  // The last of a stretch of equally dark pixels after it: a thick flat stroke is dark for several, and the
  // color beyond is past them (not a cap further out as dark as the stroke).
  while (m + 1 < n && mean(run[m + 1]) <= mean(run[m]) + 2) m++;
  // The color beyond: where the pixels after the darkest stop getting lighter (a cap or dot further out
  // does not count).
  let j = Math.min(m + 1, n - 1);
  while (j + 1 < n && mean(run[j + 1]) > mean(run[j]) + 1) j++;
  const B = run[j];
  // A stroke: darker than both sides, or off the mix between them (an edge pixel between two fills is on it).
  if (m < j && (mean(run[m]) < Math.min(mean(F), mean(B)) - 15 || share(run[m], F, B).off > 40)) {
    // The stroke's color: given, or a pixel it covers whole (nearly matched by its neighbour), else black.
    // Shares are true coverage only when it is known (or the darkest pixel is nearly black anyway).
    const whole = (m > 0 && diff(run[m], run[m - 1]) <= 8) || (m + 1 < n && diff(run[m], run[m + 1]) <= 8);
    const K: Rgb = stroke ?? (whole ? run[m] : [0, 0, 0]);
    const known = !!stroke || whole || mean(run[m]) < 40;
    const kF = (k: number) => share(run[k], F, K).k;
    const kB = (k: number) => share(run[k], B, K).k;
    // The darkest pixel mixes the stroke with the side it does not run into.
    const mUsesF = m + 1 < j && m > 0 ? kB(m + 1) > kF(m - 1) : m + 1 < j;
    const ks: number[] = [];
    for (let k = 1; k < j; k++) ks.push(k < m ? kF(k) : k > m ? kB(k) : mUsesF ? kF(k) : kB(k));
    const sw = ks.reduce((a, b) => a + b, 0);
    if (sw <= 0) return null;
    // The stroke covers the far part of its first pixel and the near part of its last one, so its ends are
    // exact from their shares (pixel centres weighted by share are off by up to 0.1 px); the centroid when
    // the two ends do not fit the total (a mark over the stroke).
    const on = ks.map((k, i) => (k >= 0.03 ? i : -1)).filter((i) => i >= 0);
    const first = on[0];
    const last = on[on.length - 1];
    const s0 = first + 1 + 1 - ks[first];
    const s1 = last + 1 + ks[last];
    if (known && on.length >= 2 && Math.abs(s1 - s0 - sw) < 0.3) return { at: (s0 + s1) / 2, width: sw };
    return { at: ks.reduce((a, k, i) => a + k * (i + 1.5), 0) / sw, width: sw };
  }
  if (diff(F, B) < 24) return null;
  let s = 1;
  for (let k = 1; k < j; k++) s += 1 - share(run[k], F, B).k;
  return { at: s, width: 0 };
}

// Run coordinates (outward from pixel v0 in direction d) back to page coordinates.
const fromRun = (v0: number, d: number, s: number) => (d > 0 ? v0 + s : v0 + 1 - s);

// --- bar ends ---

function barEnd(px: Px, pa: number, pv: number, rgb: Rgb | null, reach: number, bg: Rgb, end?: 1 | -1) {
  const hollow = !rgb || dE(rgb, bg) < PAGE_LIKE;
  return hollow ? hollowBarEnd(px, pa, pv, reach, bg) : filledBarEnd(px, pa, pv, rgb, reach, bg, end);
}

function filledBarEnd(px: Px, pa: number, pvf: number, rgb: Rgb, reach: number, bg: Rgb, end?: 1 | -1) {
  const pv = Math.floor(pvf);
  const is = (a: number, v: number) => {
    const c = px(a, v);
    return !!c && diff(c, rgb) < 60 && dE(c, rgb) < MATCH;
  };
  // A pixel well inside the bar: it and its four neighbours are the bar's color (anti-aliased fringes of a
  // dark outline on the page can match a gray fill).
  const solid = (a: number, v: number) => is(a, v) && is(a - 1, v) && is(a + 1, v) && is(a, v - 1) && is(a, v + 1);
  let seed: { a: number; v: number } | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (let dv = -reach; dv <= reach; dv++)
    for (let da = -reach; da <= reach; da++) {
      const d = da * da + dv * dv;
      if (d < bestD && d <= reach * reach && solid(pa + da, pv + dv)) [bestD, seed] = [d, { a: pa + da, v: pv + dv }];
    }
  if (!seed) return null;
  // The bar's extent across, at a line: gaps of ink that covers the bar only locally (dots, an error bar near
  // its end: the bar's color shows 12–96 lines along) are bridged when the color comes back. The page, or ink
  // running along the bar (the outline between touching bars of like colors: real bar-11), ends it.
  const extent = (v: number, dir: number) => {
    let a = seed!.a;
    for (let gap = 0, k = seed!.a + dir; Math.abs(k - seed!.a) < 4000 && gap <= 12; k += dir) {
      const c = px(k, v);
      if (!c || diff(c, bg) < 20) break;
      if (is(k, v)) [a, gap] = [k, 0];
      else if ([12, 24, 48, 96].some((t) => is(k, v - t) || is(k, v + t))) gap++;
      else break;
    }
    return a;
  };
  // On the widest line within `reach` of the seed: near the end, dots and caps may cut the bar into pieces
  // wider apart than a gap (real bar-14: three dots on a navy bar's end).
  let [a0, a1] = [extent(seed.v, -1), extent(seed.v, 1)];
  for (let dv = -reach; dv <= reach; dv++) {
    if (!solid(seed.a, seed.v + dv)) continue;
    const [b0, b1] = [extent(seed.v + dv, -1), extent(seed.v + dv, 1)];
    if (b1 - b0 > a1 - a0 + 2) {
      [a0, a1] = [b0, b1];
      seed = { a: seed.a, v: seed.v + dv };
    }
  }
  const cols: number[] = [];
  for (let a = a0 + 1; a <= a1 - 1; a++) cols.push(a);
  if (cols.length < 3) return null;
  const fill = (v: number) => cols.reduce((n, a) => n + (is(a, v) ? 1 : 0), 0) / cols.length;
  // The first line outward where the bar's color is gone and stays mostly gone for 3 more lines: a 2 px
  // median line inside a box comes back to the fill, and beyond the end a cap or dots may cover a part.
  const endOf = (d: number) => {
    for (let v = seed.v + d, k = 0; k < 4000; v += d, k++) {
      if (!px(seed.a, v)) return v;
      if (fill(v) < 0.15 && fill(v + d) < 0.6 && fill(v + 2 * d) < 0.6 && fill(v + 3 * d) < 0.6) return v;
    }
    return null;
  };
  const ends = [1, -1]
    .map((d) => ({ d, e: endOf(d) }))
    .filter((x): x is { d: number; e: number } => x.e !== null)
    .map((x) => ({ ...x, at: x.d > 0 ? x.e : x.e + 1 }));
  if (!ends.length) return null;
  const { d, e: e0 } =
    ends.find((x) => x.d === end) ?? ends.reduce((b, x) => (Math.abs(x.at - pvf) < Math.abs(b.at - pvf) ? x : b));
  // An error cap or a mean line drawn across the end covers most of it: the fill beside the cover goes on to
  // the true end (real bar-14: a navy bar's lower cap 8 px inside its end, three dots on top). Those columns,
  // when a few go on for 2 more lines, measure the end alone.
  let e = e0;
  let ends0 = cols;
  const open = cols.filter((a) => is(a, e0) && is(a, e0 + d));
  if (open.length >= Math.max(3, 0.05 * cols.length) && open.length < 0.5 * cols.length) {
    const f2 = (v: number) => open.reduce((n, a) => n + (is(a, v) ? 1 : 0), 0) / open.length;
    for (let v = e0 + d, k = 0; k < 40; v += d, k++)
      if (f2(v) < 0.15 && f2(v + d) < 0.6 && f2(v + 2 * d) < 0.6) {
        [e, ends0] = [v, open];
        break;
      }
  }
  const est: number[] = [];
  const inner: number[] = [];
  const widths: number[] = [];
  for (const a of ends0) {
    // Start on the fill: a thick or off-grid outline can tint 3 lines inside the end.
    let v0 = e - 3 * d;
    for (let k = 3; k <= 6 && !is(a, e - k * d); k++) v0 = e - (k + 1) * d;
    // ...and stop 7 lines past the end, short of an error cap above the bar.
    const run: Rgb[] = [];
    const lim = Math.abs(e + 7 * d - v0);
    for (let k = 0; k <= lim + 12; k++) {
      const c = px(a, v0 + k * d);
      if (!c) break;
      // Past the limit only while still inside a dark stroke: a thick outline (real bar-2: 7 px upscaled, with
      // a 3 px blend inside it) must end on the page to be read as a stroke.
      // A stacked bar's next segment is darker too, but a fill, not a stroke: only gray or near-black counts. The
      // pixel after the stroke is read too (real bar-20: an 11 px black outline whose page lay past the limit).
      const last = run[run.length - 1];
      const inStroke = (q: Rgb) =>
        mean(q) < mean(run[0]) - 15 && (Math.max(...q) - Math.min(...q) <= 40 || mean(q) < 70);
      if (k > lim && !inStroke(last)) break;
      run.push(c);
      // The page past the end closes the run: a cap a few px further would be a second edge.
      if (k > 0 && diff(c, bg) < 20 && dE(run[0], rgb) <= MATCH) break;
    }
    if (!run.length || dE(run[0], rgb) > MATCH) continue;
    // The run ends after 3 like pixels of another colored fill (a stacked bar's next segment, real bar-16): read
    // further, a thin segment and the one past it look like a blend of the two. Not when a dark gray stroke
    // follows: then they are the blend inside a thick outline (real bar-2).
    const colored = (c: Rgb) => Math.max(...c) - Math.min(...c) > 40 && dE(c, rgb) > 1.5 * MATCH;
    for (let q = 1; q + 2 < run.length; q++) {
      const [c0, c1, c2] = [run[q], run[q + 1], run[q + 2]];
      if (!colored(c0) || diff(c0, c1) > 8 || diff(c0, c2) > 8) continue;
      // A stroke: a dark gray one further on, or this one when something lighter follows (a thick outline in a
      // darker shade of the fill, real bar-2 and bar-21).
      const stroke = run
        .slice(q + 3)
        .some(
          (c) =>
            (Math.max(...c) - Math.min(...c) <= 40 && mean(c) < mean(run[0]) - 40) ||
            (mean(c0) < mean(run[0]) - 15 && mean(c) > mean(c0) + 10),
        );
      if (!stroke) run.length = q + 3;
      break;
    }
    const s = runStroke(run);
    if (s !== null) {
      est.push(fromRun(v0, d, s.at));
      inner.push(fromRun(v0, d, s.at - s.width / 2));
      widths.push(s.width);
    }
  }
  const g = agreeing(est);
  if (!g || g.n < Math.max(3, 0.15 * ends0.length)) return null;
  // The bar's sides to a fraction of a pixel, on lines along it a little inside the end.
  const side = (from: number, dir: number) => {
    const at: number[] = [];
    for (let k = 3; k <= 14; k++) {
      const v = e - k * d;
      const run: Rgb[] = [];
      for (let j = 0; j <= 8; j++) {
        const c = px(from - 2 * dir + j * dir, v);
        if (!c) break;
        run.push(c);
      }
      if (!run.length || dE(run[0], rgb) > MATCH) continue;
      const s = runStroke(run);
      if (s !== null) {
        at.push(fromRun(from - 2 * dir, dir, s.at));
        (dir < 0 ? sideWidths0 : sideWidths1).push(s.width);
      }
    }
    return agreeing(at)?.value ?? (dir > 0 ? from + 1 : from);
  };
  const [sideWidths0, sideWidths1]: number[][] = [[], []];
  const mid = (side(a0, -1) + side(a1, 1)) / 2;
  // A cap or line drawn just past the end merges with the outline into one thicker stroke, whose middle is
  // too far out: the end is then the stroke's inner edge plus half the outline as the bar's sides draw it.
  const med = (v: number[]) => [...v].sort((x, y) => x - y)[v.length >> 1];
  // Only when both sides draw the outline alike: a blurred or resampled bar reads them differently (real
  // bar-11: 0.8 and 1.9 px, or one not as a stroke at all), and its end stroke wider still.
  if (sideWidths0.length >= 3 && sideWidths1.length >= 3 && widths.length >= 3) {
    const [w0, w1] = [med(sideWidths0), med(sideWidths1)];
    const sideW = (w0 + w1) / 2;
    const endW = med(widths);
    if (Math.min(w0, w1) > 0.3 && Math.abs(w0 - w1) < 0.4 && endW > sideW + 0.6) {
      const gi = agreeing(inner);
      if (gi)
        return { a: mid, v: gi.value + (d * sideW) / 2, why: `bar end under a cap: ${gi.n} of ${cols.length} lines` };
    }
  }
  return { a: mid, v: g.value, why: `bar end: ${g.n} of ${cols.length} lines across agree` };
}

function hollowBarEnd(px: Px, pa: number, pvf: number, reach: number, bg: Rgb) {
  const pv = Math.floor(pvf);
  const dark = (a: number, v: number) => {
    const c = px(a, v);
    return !!c && mean(c) < mean(bg) - DARK;
  };
  // Dark runs across the value direction near p: the bar's end is the longest (a cap or a dot is shorter).
  const runs: { v: number; a0: number; a1: number }[] = [];
  for (let v = pv - reach; v <= pv + reach; v++) {
    let start: number | null = null;
    for (let k = 0; k <= reach && start === null; k++)
      start = dark(pa + k, v) ? pa + k : dark(pa - k, v) ? pa - k : null;
    if (start === null) continue;
    const walk = (dir: number) => {
      let a = start;
      for (let gap = 0, k = start + dir; gap <= 2 && Math.abs(k - start) < 4000; k += dir)
        if (dark(k, v)) [a, gap] = [k, 0];
        else if (!px(k, v)) break;
        else gap++;
      return a;
    };
    runs.push({ v, a0: walk(-1), a1: walk(1) });
  }
  const len = (r: { a0: number; a1: number }) => r.a1 - r.a0 + 1;
  const longest = Math.max(0, ...runs.map(len));
  if (longest < 8) return null;
  const best = runs
    .filter((r) => len(r) >= 0.8 * longest)
    .reduce((b, r) => (Math.abs(r.v - pv) < Math.abs(b.v - pv) ? r : b));
  const est: number[] = [];
  let n = 0;
  // Away from the bar's sides: their outlines run along the value direction.
  // Past a flat band of gray on either side, as far as the page (real bar-2: a 6 px outline with 7 rows of
  // gray anti-aliasing above it, upscaled); not into a marker or cap (dark) or a fill (colored).
  const aq = Math.round(best.a0 + (best.a1 - best.a0) / 4);
  const band = (dir: number) => {
    let k = 5;
    while (k < 24) {
      const c = px(aq, best.v + dir * (k + 1));
      if (!c || Math.max(...c) - Math.min(...c) > 20 || mean(c) < mean(bg) - 3 * DARK) break;
      k++;
      // (the first page pixel past the band ends the run)
      if (mean(c) > mean(bg) - 20) break;
    }
    return k;
  };
  const [w0, w1] = [band(-1), band(1) + 1];
  for (let a = best.a0 + 3; a <= best.a1 - 3; a++, n++) {
    const run: Rgb[] = [];
    for (let k = -w0; k <= w1; k++) {
      const c = px(a, best.v + k);
      if (c) run.push(c);
    }
    if (run.length < w0 + w1 + 1) continue;
    const s = runEdge(run);
    if (s !== null) est.push(best.v - w0 + s);
  }
  const g = agreeing(est);
  if (!g || g.n < Math.max(3, 0.15 * n)) return null;
  return { a: (best.a0 + best.a1 + 1) / 2, v: g.value, why: `hollow bar end: ${g.n} of ${n} lines agree` };
}

// --- markers ---

function marker(img: PixelImage, p: Point, rgb: Rgb | null, reach: number, bg: Rgb) {
  const target: Rgb = rgb && dE(rgb, bg) >= PAGE_LIKE ? rgb : [0, 0, 0];
  const r = reach + MAX_MARKER;
  const x0 = Math.max(0, Math.floor(p.x) - r);
  const y0 = Math.max(0, Math.floor(p.y) - r);
  const x1 = Math.min(img.width - 1, Math.floor(p.x) + r);
  const y1 = Math.min(img.height - 1, Math.floor(p.y) + r);
  const W = x1 - x0 + 1;
  const H = y1 - y0 + 1;
  if (W < 3 || H < 3) return null;
  const px = framed(img, 'y');
  // Each pixel's share of the marker color against the page (0 for pixels off that mix: other colors).
  const alpha = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const c = px(x0 + x, y0 + y);
      if (!c) continue;
      const s = share(c, bg, target);
      if (s.span > 0 && s.off < 0.2 * s.span + 12) alpha[y * W + x] = s.k;
    }
  // Thin strokes (a connecting line, an error bar) have no pixel whose 3 × 3 neighbourhood is all marker.
  const core = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      let m = 1;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) m = Math.min(m, alpha[(y + dy) * W + x + dx]);
      core[y * W + x] = m >= 0.5 ? 1 : 0;
    }
  // A pixel's share of the marker color against whatever it is mixed with: of the colors within 2 px that
  // are not the marker's, the one the pixel lies closest to a mix with (the page, or a marker or line under
  // this one: an edge over another series' marker is not a mix with the page).
  const localShare = (x: number, y: number) => {
    const c = px(x0 + x, y0 + y);
    if (!c) return 0;
    if (dE(c, target) < MATCH) return 1;
    let best = { k: alpha[y * W + x], off: Number.POSITIVE_INFINITY };
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const o = px(x0 + x + dx, y0 + y + dy);
        if (!o || dE(o, target) < 3 * MATCH) continue;
        // (only pure other colors: an anti-aliased edge pixel of this marker is on the same mix)
        const ob = share(o, bg, target);
        if (ob.k >= 0.05 && ob.off < 0.2 * ob.span + 12) continue;
        const s = share(c, o, target);
        if (s.off < best.off) best = { k: s.k, off: s.off };
      }
    return best.off < 20 ? best.k : alpha[y * W + x];
  };
  const pick = (mask: Uint8Array, grow: number, kind: string) => {
    const labels = new Int32Array(W * H);
    const comps: { x0: number; y0: number; x1: number; y1: number; d: number; id: number }[] = [];
    const seen = new Map<number, (typeof comps)[number]>();
    const on = mask.slice();
    // Label 8-connected components.
    let id = 0;
    const stack: number[] = [];
    for (let i = 0; i < on.length; i++) {
      if (on[i] !== 1) continue;
      id++;
      on[i] = 2;
      stack.push(i);
      const c = { x0: W, y0: H, x1: -1, y1: -1, d: Number.POSITIVE_INFINITY, id };
      while (stack.length) {
        const j = stack.pop() as number;
        labels[j] = id;
        const x = j % W;
        const y = (j - x) / W;
        [c.x0, c.x1, c.y0, c.y1] = [Math.min(c.x0, x), Math.max(c.x1, x), Math.min(c.y0, y), Math.max(c.y1, y)];
        c.d = Math.min(c.d, Math.hypot(x0 + x + 0.5 - p.x, y0 + y + 0.5 - p.y));
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H || on[ny * W + nx] !== 1) continue;
            on[ny * W + nx] = 2;
            stack.push(ny * W + nx);
          }
      }
      comps.push(c);
      seen.set(id, c);
    }
    const fits = comps.filter((c) => c.d <= reach && Math.max(c.x1 - c.x0, c.y1 - c.y0) + 1 <= MAX_MARKER);
    if (!fits.length) return null;
    const best = fits.reduce((b, c) => (c.d < b.d ? c : b));
    // The marker: its core grown back by `grow` px; centroid of each pixel's share of the marker color.
    let sw = 0;
    let sx = 0;
    let sy = 0;
    for (let y = Math.max(0, best.y0 - grow); y <= Math.min(H - 1, best.y1 + grow); y++)
      for (let x = Math.max(0, best.x0 - grow); x <= Math.min(W - 1, best.x1 + grow); x++) {
        let near = false;
        for (let dy = -grow; dy <= grow && !near; dy++)
          for (let dx = -grow; dx <= grow && !near; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            near = nx >= 0 && ny >= 0 && nx < W && ny < H && labels[ny * W + nx] === best.id;
          }
        if (!near) continue;
        const w = localShare(x, y);
        sw += w;
        sx += w * (x0 + x + 0.5);
        sy += w * (y0 + y + 0.5);
      }
    if (sw <= 0) return null;
    return { x: sx / sw, y: sy / sw, why: `${kind} marker, ${best.x1 - best.x0 + 1} × ${best.y1 - best.y0 + 1} px` };
  };
  // The core grown back misses the thin corners of a triangle; the marker within a disk around that first
  // middle does not. The disk grows until the mass it adds per pixel of radius is small: past the marker's
  // edge only lines attached to it add (a connecting line, an error bar), and little of them is taken in.
  const refine = (m: { x: number; y: number; why: string }) => {
    let c = { x: m.x, y: m.y };
    const massIn = (r: number, cx: number, cy: number) => {
      let sw = 0;
      let sx = 0;
      let sy = 0;
      for (let y = Math.max(0, Math.floor(cy - y0 - r - 1)); y <= Math.min(H - 1, Math.ceil(cy - y0 + r)); y++)
        for (let x = Math.max(0, Math.floor(cx - x0 - r - 1)); x <= Math.min(W - 1, Math.ceil(cx - x0 + r)); x++) {
          if (Math.hypot(x0 + x + 0.5 - cx, y0 + y + 0.5 - cy) > r) continue;
          const w = localShare(x, y);
          sw += w;
          sx += w * (x0 + x + 0.5);
          sy += w * (y0 + y + 0.5);
        }
      return { sw, x: sw ? sx / sw : cx, y: sw ? sy / sw : cy };
    };
    let R = 2;
    while (R < MAX_MARKER / 2) {
      const now = massIn(R, c.x, c.y).sw;
      if (massIn(R + 1, c.x, c.y).sw - now < 0.15 * now + 1) break;
      R++;
    }
    R += 0.75;
    for (let i = 0; i < 3; i++) {
      const q = massIn(R, c.x, c.y);
      if (!q.sw) break;
      c = { x: q.x, y: q.y };
    }
    return { ...c, why: m.why };
  };
  const filled = pick(core, 2, 'filled');
  if (filled) return refine(filled);
  // Hollow markers: the ring itself (symmetric about the middle).
  const ring = new Uint8Array(W * H);
  for (let i = 0; i < ring.length; i++) ring[i] = alpha[i] >= 0.5 ? 1 : 0;
  const hollow = pick(ring, 1, 'hollow');
  return hollow && refine(hollow);
}

// --- error bar ends ---

function errorEnd(px: Px, pa: number, pvf: number, rgb: Rgb | null, reach: number, bg: Rgb) {
  const pv = Math.floor(pvf);
  const colored = !!rgb && dE(rgb, bg) >= PAGE_LIKE && Math.max(...rgb) - Math.min(...rgb) >= 30;
  const target: Rgb = colored && rgb ? rgb : [0, 0, 0];
  // Ink: a pixel holding at least a third of the error bar's color over the page (thin anti-aliased lines
  // have no pixel of the full color).
  const inkShare = (c: Rgb | null) => {
    if (!c) return 0;
    const s = share(c, bg, target);
    return s.off < 0.12 * s.span + 10 ? s.k : 0;
  };
  // (half: a gray fill on the white-black mix is not a black stroke, and a thin line has a pixel at least half
  // covered wherever it crosses)
  const ink = (a: number, v: number) => inkShare(px(a, v)) >= 0.5;
  // Ink in a thin stroke along the value direction: at most 4 px wide across (not a dot, a marker or a cap).
  const thin = (a: number, v: number) => {
    if (!ink(a, v)) return false;
    let n = 1;
    for (let k = 1; k <= 4 && ink(a - k, v); k++) n++;
    for (let k = 1; k <= 4 && ink(a + k, v); k++) n++;
    return n <= 4;
  };
  // The error line: the line along the value direction with the most thin ink near p (with any ink when the
  // line shows for less than 3 px, between a cap and a bar).
  const column = (test: (a: number, v: number) => boolean) => {
    let best = { a: pa, n: 0 };
    for (let a = pa - reach; a <= pa + reach; a++) {
      let n = 0;
      for (let v = pv - 2 * reach; v <= pv + 2 * reach; v++) n += test(a, v) ? 1 : 0;
      if (n > best.n || (n === best.n && Math.abs(a - pa) < Math.abs(best.a - pa))) best = { a, n };
    }
    return best;
  };
  let { a: ac, n: most } = column(thin);
  if (most < 3) ({ a: ac, n: most } = column(ink));
  if (most < 3) return null;
  const across = (v: number) => {
    let lo = ac;
    let hi = ac;
    if (!ink(ac, v)) return { lo, hi: hi - 1 };
    while (ac - lo < 60 && ink(lo - 1, v)) lo--;
    while (hi - ac < 60 && ink(hi + 1, v)) hi++;
    return { lo, hi };
  };
  // Runs of ink along the line near p; each run's two ends are candidates.
  type Span = { lo: number; hi: number };
  const ends: { end: number; d: number; cap: (Span & { v: number }) | null; line: Span; real: boolean }[] = [];
  for (let v = pv - reach; v <= pv + reach; v++) {
    if (!ink(ac, v) || (v > pv - reach && ink(ac, v - 1))) continue;
    let r0 = v;
    while (v - r0 < 4000 && ink(ac, r0 - 1)) r0--;
    let r1 = v;
    while (r1 - v < 4000 && ink(ac, r1 + 1)) r1++;
    for (const [end, d] of [
      [r0, -1],
      [r1, 1],
    ]) {
      // The line's width just inside the end: the narrowest of a few lines (crossings are wider).
      let line: Span = { lo: ac, hi: ac };
      let w = Number.POSITIVE_INFINITY;
      for (let k = 1; k <= 6; k++) {
        const r = across(end - d * k);
        if (r.hi >= r.lo && r.hi - r.lo + 1 < w) [w, line] = [r.hi - r.lo + 1, r];
      }
      if (!Number.isFinite(w)) w = 1;
      // A cap: a line at the end much wider than the error line.
      let cap: { lo: number; hi: number; v: number } | null = null;
      for (let k = 0; k <= 2; k++) {
        const r = across(end - d * k);
        if (r.hi - r.lo + 1 >= Math.max(w, 2) + 4 && (!cap || r.hi - r.lo > cap.hi - cap.lo))
          cap = { ...r, v: end - d * k };
      }
      // A cap has the same on both sides (page, or a bar's fill for an end inside the bar); a bar's outline
      // or an axis line crossed by the error line has the bar on one side only.
      if (cap) {
        let same = 0;
        let n = 0;
        for (let a = cap.lo; a <= cap.hi; a++) {
          if (a >= line.lo - 1 && a <= line.hi + 1) continue;
          let t = 0;
          while (t < 4 && ink(a, end - d * t)) t++;
          // (the lighter of the two lines past the cap's ink: a faint edge, or a bar's outline right after)
          const i0 = px(a, end - d * t);
          const i1 = px(a, end - d * (t + 1));
          const i = i0 && i1 ? (mean(i0) >= mean(i1) ? i0 : i1) : null;
          const o = px(a, end + 2 * d);
          n++;
          if (i && o && diff(i, o) <= 30) same++;
        }
        if (same < Math.max(2, 0.5 * n)) cap = null;
      }
      // Without a cap, an end is real when the line stops on what is beside it (not under a marker or a dot,
      // not at a bar's edge): beside the line before the end, beside it past the end and past the end itself.
      const besideIn = px(line.lo - 4, end - 2 * d);
      const besideOut = px(line.lo - 4, end + 2 * d);
      const beyond = px(ac, end + 2 * d);
      const narrow = [0, 1, 2].every((k) => {
        const r = across(end - d * k);
        return r.hi - r.lo + 1 <= w + 2;
      });
      const real =
        !!cap ||
        (narrow &&
          r1 - r0 >= 8 &&
          !!besideIn &&
          !!besideOut &&
          !!beyond &&
          diff(besideIn, besideOut) <= 30 &&
          diff(besideOut, beyond) <= 30);
      ends.push({ end, d, cap, line, real });
    }
    v = r1;
  }
  if (!ends.length) return null;
  const pos = (e: { end: number; d: number }) => (e.d > 0 ? e.end + 1 : e.end);
  const pool = ends.some((e) => e.real) ? ends.filter((e) => e.real) : ends;
  const best = pool.reduce((b, e) => (Math.abs(pos(e) - pvf) < Math.abs(pos(b) - pvf) ? e : b));
  const { end, d, cap, line } = best;
  const est: number[] = [];
  let mid: number | null = null;
  if (cap) {
    // The cap's ends along it (the butt ends sit cap / 2 either side of the line), on its darkest line.
    let row = cap.v;
    for (let k = 0; k <= 2; k++) {
      const v = end - d * k;
      const a = Math.round((cap.lo + cap.hi) / 2);
      if (inkShare(px(a - 2, v)) + inkShare(px(a + 2, v)) > inkShare(px(a - 2, row)) + inkShare(px(a + 2, row)))
        row = v;
    }
    const capEnd = (from: number, dir: number) => {
      const run: Rgb[] = [];
      for (let j = 0; j <= 7; j++) {
        const c = px(from - 2 * dir + j * dir, row);
        if (!c) return null;
        run.push(c);
      }
      const s = runEdge(run);
      return s === null ? null : fromRun(from - 2 * dir, dir, s);
    };
    const l = capEnd(cap.lo, -1);
    const r = capEnd(cap.hi, 1);
    if (l !== null && r !== null) mid = (l + r) / 2;
    // The cap's middle along the value direction, on its columns clear of the error line.
    const v0 = end - 3 * d;
    for (let a = cap.lo; a <= cap.hi; a++) {
      if (a >= line.lo - 1 && a <= line.hi + 1) continue;
      const run: Rgb[] = [];
      for (let k = 0; k <= 8; k++) {
        const c = px(a, v0 + k * d);
        if (c) run.push(c);
      }
      const s = runEdge(run, target);
      if (s !== null) est.push(fromRun(v0, d, s));
    }
  } else {
    // A butt end: the line's ink summed across it, line by line along it, as a share of a full line.
    const sum = (v: number) => {
      let s = 0;
      for (let a = ac - 4; a <= ac + 4; a++) s += inkShare(px(a, v));
      return s;
    };
    const full = sum(end - d * 4);
    if (full > 0.5) {
      let s = 0;
      for (let k = 0; k <= 5; k++) s += clamp(sum(end - d * 3 + k * d) / full, 0, 1);
      est.push(fromRun(end - d * 3, d, s));
    }
  }
  // The middle across: the error line's ink centroid on lines a little inside the end where it is alone (a dot
  // or a crossing makes a line wider), else the cap's middle.
  const w = line.hi - line.lo + 1;
  const mids: number[] = [];
  for (let k = 2; k <= 12; k++) {
    const v = end - d * k;
    const r = across(v);
    if (r.hi < r.lo || r.hi - r.lo + 1 > w + 1) continue;
    let sw = 0;
    let s = 0;
    for (let a = r.lo - 1; a <= r.hi + 1; a++) {
      const k = inkShare(px(a, v));
      sw += k;
      s += k * (a + 0.5);
    }
    if (sw > 0.5) mids.push(s / sw);
  }
  // (a line middle off the cap is something else, such as a dot's edge; a dot over one half of the cap moves
  // the cap's middle, not the line's)
  const lineMid = agreeing(mids);
  if (lineMid && lineMid.n >= 3 && (!cap || (lineMid.value > cap.lo + 1 && lineMid.value < cap.hi)))
    mid = lineMid.value;
  mid ??= ac + 0.5;
  const g = agreeing(est);
  if (!g) return null;
  return { a: mid, v: g.value, why: cap ? `error bar cap, ${g.n} lines agree` : 'error bar end (no cap)' };
}

// --- lines ---

function lineAcross(px: Px, pa: number, pv: number, rgb: Rgb | null, reach: number, bg: Rgb) {
  const target: Rgb = rgb && dE(rgb, bg) >= PAGE_LIKE ? rgb : [0, 0, 0];
  const lum = (a: number, v: number) => {
    const c = px(a, v);
    return c ? mean(c) : mean(bg);
  };
  // A line crossing: a pixel darker than what lies 4 px to either side, and toward the line's color.
  const crossing = (a: number, v: number) => {
    const c = px(a, v);
    const lo = px(a, v - 4);
    const hi = px(a, v + 4);
    if (!c || !lo || !hi) return false;
    const side = mean(lo) >= mean(hi) ? lo : hi;
    if (Math.min(mean(lo), mean(hi)) - mean(c) < 30) return false;
    const sh = share(c, side, target);
    return sh.k >= 0.3 && sh.off < 0.25 * sh.span + 15;
  };
  const est: number[] = [];
  for (let a = pa - 3; a <= pa + 3; a++) {
    let hit: number | null = null;
    for (let j = 0; j <= reach && hit === null; j++)
      hit = crossing(a, pv + j) ? pv + j : crossing(a, pv - j) ? pv - j : null;
    if (hit === null) continue;
    // The darkest pixel of the crossing, and the run of 6 px either side of it.
    let m = hit;
    for (let v = hit - 2; v <= hit + 2; v++) if (lum(a, v) < lum(a, m)) m = v;
    const run: Rgb[] = [];
    for (let v = m - 6; v <= m + 6; v++) {
      const c = px(a, v);
      if (c) run.push(c);
    }
    if (run.length < 13) continue;
    const s = runEdge(run, rgb && dE(rgb, bg) >= PAGE_LIKE ? rgb : null);
    if (s !== null && Math.abs(s - 6.5) <= MAX_LINE_RUN / 2) est.push(m - 6 + s);
  }
  const g = agreeing(est);
  if (!g) return null;
  return { a: pa + 0.5, v: g.value, why: `line middle, ${g.n} of 7 lines agree` };
}

/**
 * A rough point moved onto the chart element it means (see the file header). `rgb` is the element's color
 * (null: black strokes, or a hollow bar or marker). `valueDir` is the value axis' direction: bar ends and
 * error ends move along it and are centered across it; lines are searched along it. Null when nothing fits
 * within `reach` px.
 */
export function snapChartPoint(img: PixelImage, p: Point, opts: SnapOptions): SnapResult | null {
  const { rgb, role, valueDir } = opts;
  const reach = Math.max(1, Math.round(opts.reach));
  const bg = pageAround(img, p, reach + 24, role === 'bar-end');
  const px = framed(img, valueDir);
  const [pa, pv] = valueDir === 'y' ? [Math.floor(p.x), Math.floor(p.y)] : [Math.floor(p.y), Math.floor(p.x)];
  const pv0 = valueDir === 'y' ? p.y : p.x;
  let found: { a: number; v: number; why: string } | null = null;
  if (role === 'marker') {
    const m = marker(img, p, rgb, reach, bg);
    found = m && (valueDir === 'y' ? { a: m.x, v: m.y, why: m.why } : { a: m.y, v: m.x, why: m.why });
  } else if (role === 'bar-end') found = barEnd(px, pa, pv0, rgb, reach, bg, opts.end);
  else if (role === 'error-end') found = errorEnd(px, pa, pv0, rgb, reach, bg);
  else found = lineAcross(px, pa, pv, rgb, reach, bg);
  if (!found) return null;
  const point = valueDir === 'y' ? { x: found.a, y: found.v } : { x: found.v, y: found.a };
  const moved = Math.hypot(point.x - p.x, point.y - p.y);
  // The value end must lie within reach along the value direction (across, a bar's middle may be far off).
  if (Math.abs(found.v - pv0) > reach + 1) return null;
  return { point, moved, why: found.why };
}
