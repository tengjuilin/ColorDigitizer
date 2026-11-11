// Pie and donut slices (pure): `detectWedges` walks a ring's circle and splits it into runs of one color, so the
// slices' angles add up to exactly a full turn; `slicePercents` turns them into shares. Page angles are radians
// from +x toward +y (clockwise on screen), as in angles.ts.

import { deltaE2000, rgbToLab } from 'colormeris';
import type { Lab, PixelImage, Point, Rgb } from '../../types/index.ts';
import { normAngle, sweep, TAU } from './angles.ts';
import { pageColor, sampleRgb } from './circle.ts';

/** A slice: page angles a0 < a1 (a0 in [0, 2π), a1 − a0 ≤ 2π) and its color. */
export interface Wedge {
  a0: number;
  a1: number;
  rgb: Rgb;
}

// RGB distance from the line between two slice colors above which a gap holds a separator: anti-aliased pixels
// between two touching slices are blends of the two and lie on that line, a white or dark line pulls them off it.
const SEP_DIST = 25;
// A run needs this many samples (about px of arc) to be a slice rather than part of a boundary's blend.
const MIN_RUN = 2;
// A step inside a run (ΔE2000 between the means of STEP_W samples on each side, STEP_GAP samples from the step,
// each within STEP_FLAT of its mean) that splits it: see detectWedges.
const STEP_DE = 2.5;
const STEP_W = 4;
const STEP_GAP = 2;
const STEP_FLAT = 1.2;

interface Run {
  start: number;
  end: number;
  lab: Lab;
  rgb: Rgb;
  n: number;
}

const segmentDistance = (c: Rgb, a: Rgb, b: Rgb) => {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  const t = len2 ? Math.max(0, Math.min(1, (ac[0] * ab[0] + ac[1] * ab[1] + ac[2] * ab[2]) / len2)) : 0;
  return Math.hypot(ac[0] - t * ab[0], ac[1] - t * ab[1], ac[2] - t * ab[2]);
};

const projection = (c: Rgb, a: Rgb, b: Rgb) => {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  return len2 ? ((c[0] - a[0]) * ab[0] + (c[1] - a[1]) * ab[1] + (c[2] - a[2]) * ab[2]) / len2 : 0.5;
};

/**
 * The slices of one ring (r0 = 0 for a pie) around `center`. The ring is sampled every ~1 px of arc on five circles
 * between 30% and 78% of the way out and each angle takes the per-channel median, so text printed inside a slice
 * (on one or two of the circles) does not split it. Runs of one color (ΔE2000 < tol, default 7, of the run's mean,
 * and of both neighbours) are slices; a run of page color or dark gray shorter than `maxSep` px of arc (default 4)
 * is a separator, and so is a page-colored gap as wide at every radius (an exploded pie). A sharp step of a few ΔE
 * between two flat stretches splits a run (pale neighbours). Between two slices the boundary is the separator's
 * middle (weighted by how far each sample is off the blend of the two colors) or, when they touch, where the blend
 * is half way. Runs of nearly one color with no separator between them are one slice, and so are same-colored runs
 * split by a label (the gap leaves the ring's inner and outer edges in their color, where a separator line crosses
 * the whole ring). Each slice ends where the next begins, so the angles add up to 2π.
 */
export function detectWedges(
  img: PixelImage,
  center: Point,
  ring: { r0: number; r1: number },
  opts: { tol?: number; maxSep?: number } = {},
): Wedge[] {
  const tol = opts.tol ?? 7;
  const maxSep = opts.maxSep ?? 4;
  const bg = pageColor(img, center, ring.r1);
  const bgLab = rgbToLab(bg);
  const thick = ring.r1 - ring.r0;
  const radii = (thick >= 8 ? [0.3, 0.42, 0.54, 0.66, 0.78] : [0.5]).map((f) => ring.r0 + f * thick);
  const rm = radii[radii.length >> 1];
  if (!(rm > 1)) return [];
  const N = Math.max(360, Math.ceil(TAU * rm));
  const arc = (TAU / N) * rm; // px of arc per sample

  const rgb: Rgb[] = [];
  const lab: Lab[] = [];
  const vals = radii.map(() => [0, 0, 0]);
  for (let i = 0; i < N; i++) {
    const a = (i * TAU) / N;
    radii.forEach((r, k) => (vals[k] = sampleRgb(img, center.x + r * Math.cos(a), center.y + r * Math.sin(a))));
    const c: Rgb = [0, 1, 2].map((ch) => {
      const v = vals.map((x) => x[ch]).sort((p, q) => p - q);
      return v[v.length >> 1];
    }) as Rgb;
    rgb.push(c);
    lab.push(rgbToLab(c));
  }
  const at = (i: number) => ((i % N) + N) % N;
  const dE = (i: number, j: number) => deltaE2000(lab[at(i)], lab[at(j)]);
  const pure = rgb.map((_, i) => dE(i, i - 1) < tol && dE(i, i + 1) < tol);

  const s0 = pure.indexOf(false);
  const mean = (from: number, to: number): Rgb => {
    const s = [0, 0, 0];
    for (let j = from; j <= to; j++) for (let ch = 0; ch < 3; ch++) s[ch] += rgb[at(j)][ch];
    return s.map((v) => Math.round(v / (to - from + 1))) as Rgb;
  };
  // One color all round (or a slow drift): a single slice.
  if (s0 < 0) return [{ a0: 0, a1: TAU, rgb: mean(0, N - 1) }];

  // Runs of pure samples close to the run's mean color, in indexes unwrapped from s0 (so none wraps around).
  const runs: Run[] = [];
  let cur: Run | null = null;
  for (let j = 0; j < N; j++) {
    const i = at(s0 + j);
    if (!pure[i]) {
      cur = null;
      continue;
    }
    if (cur && deltaE2000(lab[i], cur.lab) < tol) {
      cur.end = j;
      cur.n++;
      cur.lab = cur.lab.map((v, k) => v + (lab[i][k] - v) / cur!.n) as Lab;
      continue;
    }
    cur = { start: j, end: j, lab: lab[i], rgb: rgb[i], n: 1 };
    runs.push(cur);
  }
  // A sharp small step inside a run is a boundary between two pale slices that the tolerance joined (pie-8's
  // #d5dbde | #e8eef0 | #f7fdff, donut-8's #f5f5f5 | #dfdfdf: about 4 ΔE apart): STEP_W flat samples on each side,
  // STEP_GAP samples of blend between, and their means at least STEP_DE apart. A gradient changes too slowly and
  // noise is not flat, so neither splits. The two halves are `hard`: the same-color merge below keeps them apart.
  const hard = new Map<Run, Run>();
  const labMean = (from: number, to: number): Lab => {
    const s = [0, 0, 0];
    for (let j = from; j <= to; j++) for (let k = 0; k < 3; k++) s[k] += lab[at(s0 + j)][k];
    return s.map((v) => v / (to - from + 1)) as Lab;
  };
  const flat = (from: number, to: number, m: Lab) => {
    for (let j = from; j <= to; j++) if (deltaE2000(lab[at(s0 + j)], m) > STEP_FLAT) return false;
    return true;
  };
  for (let k = 0; k < runs.length; k++) {
    const r = runs[k];
    let best = { j: -1, d: 0 };
    for (let j = r.start + STEP_W + STEP_GAP; j <= r.end - STEP_W - STEP_GAP; j++) {
      const lo = labMean(j - STEP_GAP - STEP_W + 1, j - STEP_GAP);
      const hi = labMean(j + STEP_GAP, j + STEP_GAP + STEP_W - 1);
      const d = deltaE2000(lo, hi);
      if (d >= STEP_DE && d > best.d && flat(j - STEP_GAP - STEP_W + 1, j - STEP_GAP, lo)) {
        if (flat(j + STEP_GAP, j + STEP_GAP + STEP_W - 1, hi)) best = { j, d };
      } else if (best.j >= 0 && d < best.d) break; // past the step's peak: split there, the rest is scanned next
    }
    if (best.j < 0) continue;
    const left: Run = { ...r, end: best.j - 1, n: best.j - r.start };
    const right: Run = { ...r, start: best.j + 1, n: r.end - best.j };
    left.lab = labMean(left.start, left.end);
    right.lab = labMean(right.start, right.end);
    runs.splice(k, 1, left, right);
    hard.set(left, right);
  }
  for (const r of runs) r.rgb = mean(s0 + r.start, s0 + r.end);

  // Page along the circle of radius R both ways from angle t, px (up to `limit`).
  const pageRun = (R: number, t: number, limit: number) => {
    let len = 0;
    for (const dir of [-1, 1])
      for (let d = dir > 0 ? 0.5 : -0.5; Math.abs(d) < limit; d += dir) {
        const u = t + d / R;
        if (deltaE2000(rgbToLab(sampleRgb(img, center.x + R * Math.cos(u), center.y + R * Math.sin(u))), bgLab) >= tol)
          break;
        len++;
      }
    return len;
  };
  // An exploded pie's gap: its sides are parallel (each slice moved out along its middle), so it is as wide in px
  // at 30%, 54% and 78% of the ring (each within 35% of their median), where a page-colored slice widens with the
  // radius and a label is page on only some of the circles and not at the ring's edges (pie-4: 14 gaps 8–10 px wide were slices of 0.6–1.4%;
  // donut-10's three-line white labels and pie-8's near-white 3% slice must not pass). Needs a thick ring.
  const gapRadii = [0.3, 0.54, 0.78].map((f) => ring.r0 + f * thick);
  const edgeRadii = [ring.r0 + 0.12 * thick, ring.r0 + 0.92 * thick];
  const parallelGap = (r: Run) => {
    if (gapRadii[2] / gapRadii[0] < 1.5) return false;
    const t = ((s0 + (r.start + r.end) / 2) * TAU) / N;
    const w = gapRadii.map((R) => pageRun(R, t, R * Math.PI));
    const m = [...w].sort((a, b) => a - b)[1];
    const parallel = m >= maxSep && w.every((x) => Math.abs(x - m) <= 0.35 * m);
    // Edge to edge, as a gap runs: a label's letter gaps leave the ring's edges in the slice color.
    return parallel && edgeRadii.every((R) => pageRun(R, t, 2 * m) > 0);
  };
  const isSeparator = (r: Run) => {
    const lab0 = rgbToLab(r.rgb);
    const chroma = Math.hypot(lab0[1], lab0[2]);
    const pageLike = deltaE2000(lab0, bgLab) < tol;
    const dark = lab0[0] < 35 && chroma < 12;
    return ((pageLike || dark) && r.n * arc < maxSep) || (pageLike && parallelGap(r));
  };
  let slices = runs.filter((r) => r.n >= MIN_RUN && !isSeparator(r));
  if (!slices.length) return [];

  // Samples between two slices (unwrapped indexes, both slices' edge samples included) and the farthest of them
  // from the blend of the two colors.
  const gapOf = (a: Run, b: Run) => {
    const to = b.start > a.end ? b.start : b.start + N;
    let far = 0;
    for (let j = a.end; j <= to; j++) far = Math.max(far, segmentDistance(rgb[at(s0 + j)], a.rgb, b.rgb));
    return { from: a.end, to, far };
  };
  // A short run between two runs of one color, its color a blend of theirs with the page or black, is text
  // printed in a slice that the median of the circles missed because the label covers most of them (a white
  // "49.4%" in a donut): drop it, and glue its neighbours together below. Two slices of one color side by side
  // with a thin pale one between them would be read the same way; palettes rarely repeat that closely.
  const glued = new Set<Run>();
  const sameLab = (a: Run, b: Run) => deltaE2000(rgbToLab(a.rgb), rgbToLab(b.rgb)) < STEP_DE;
  for (let k = 0; slices.length > 2 && k < slices.length; ) {
    const a = slices[k];
    const b = slices[(k + 1) % slices.length];
    const c = slices[(k + 2) % slices.length];
    const short = b.n * arc < Math.max(maxSep, 0.25 * thick);
    const textLike =
      segmentDistance(b.rgb, a.rgb, bg) <= SEP_DIST || segmentDistance(b.rgb, a.rgb, [0, 0, 0]) <= SEP_DIST;
    // b may be close to a's color when the step split above cut it off a (donut-10's three-line white label).
    if (short && textLike && sameLab(a, c) && (!sameLab(a, b) || hard.get(a) === b || hard.get(b) === c)) {
      slices.splice((k + 1) % slices.length, 1);
      glued.add(a);
      continue;
    }
    k++;
  }
  // Whether a gap between two runs of one color holds a line across the whole ring: some angle in it is off that
  // color both near the inner and near the outer edge. A separator line (or a page gap) runs edge to edge; a label
  // printed in the slice covers its middle and leaves the edges in the slice's color (donut-1's white "49%" and
  // pie-5's boxed "15%" split their slices before this check).
  const crosses = (a: Run, b: Run) => {
    const { from, to } = gapOf(a, b);
    const ref = rgbToLab(a.rgb);
    return Array.from({ length: to - from + 1 }, (_, i) => ((s0 + from + i) * TAU) / N).some((t) =>
      edgeRadii.every(
        (r) => deltaE2000(rgbToLab(sampleRgb(img, center.x + r * Math.cos(t), center.y + r * Math.sin(t))), ref) >= tol,
      ),
    );
  };
  // Same color with nothing across the ring between: one slice split by a blip (noise, a stray mark, a label).
  for (let k = 0; slices.length > 1 && k < slices.length; ) {
    const a = slices[k];
    const b = slices[(k + 1) % slices.length];
    // Halves of one slice split by a blip have its color; pale neighbours a few ΔE apart with a thin separator
    // between (pie-8's Email and Webchat) are two slices, unless glued around a label above.
    const close = deltaE2000(rgbToLab(a.rgb), rgbToLab(b.rgb)) < STEP_DE;
    const blip = close && (gapOf(a, b).far <= SEP_DIST || !crosses(a, b));
    if (hard.get(a) !== b && sameLab(a, b) && (glued.has(a) || blip)) {
      if (k + 1 === slices.length) {
        // The last run and the first are one slice across s0: it starts before index 0 (gapOf and `at` unwrap it).
        slices = [{ start: a.start - N, end: b.end, lab: b.lab, rgb: b.rgb, n: a.n + b.n }, ...slices.slice(1, -1)];
        break;
      }
      const merged: Run = { start: a.start, end: b.end, lab: a.lab, rgb: a.rgb, n: a.n + b.n };
      if (glued.has(b)) glued.add(merged);
      slices.splice(k, 2, merged);
      continue;
    }
    k++;
  }
  if (slices.length === 1) return [{ a0: 0, a1: TAU, rgb: slices[0].rgb }];

  // The boundary between consecutive slices, as a fractional unwrapped index.
  const boundary = (a: Run, b: Run) => {
    const { from, to, far } = gapOf(a, b);
    if (far > SEP_DIST) {
      let w = 0;
      let s = 0;
      for (let j = from; j <= to; j++) {
        const d = segmentDistance(rgb[at(s0 + j)], a.rgb, b.rgb);
        w += d;
        s += d * j;
      }
      return s / w;
    }
    for (let j = from; j < to; j++) {
      const p = projection(rgb[at(s0 + j)], a.rgb, b.rgb);
      const q = projection(rgb[at(s0 + j + 1)], a.rgb, b.rgb);
      if (p < 0.5 && q >= 0.5) return j + (0.5 - p) / (q - p);
    }
    return (from + to) / 2;
  };
  const angleOf = (j: number) => normAngle(((s0 + j) * TAU) / N);
  const bounds = slices.map((a, k) => angleOf(boundary(a, slices[(k + 1) % slices.length])));
  const out = slices.map((r, k) => {
    const a0 = bounds[(k - 1 + slices.length) % slices.length];
    return { a0, a1: a0 + sweep(a0, bounds[k]), rgb: r.rgb };
  });
  return out.sort((p, q) => p.a0 - q.a0);
}

/** Each slice's share of the full turn, in percent (they add up to 100). */
export function slicePercents(wedges: { a0: number; a1: number }[]): number[] {
  return wedges.map((w) => ((w.a1 - w.a0) / TAU) * 100);
}
