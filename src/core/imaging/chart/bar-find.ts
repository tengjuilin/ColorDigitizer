// Finding a bar chart's bars from pixels alone, for when the decision model's element boxes are no use (real
// Jev boxes every bar of bar-6 at one spot, at confidence 0.05): the bars cross a line just off the baseline,
// so the runs of fill along that line are the bars, and a walk from there away from the baseline, until the
// plot area's page, gives each bar's colored segments (one per series in a stacked bar).

import { deltaE76, rgbToLab } from 'colormeris';
import type { Box, PixelImage, Rgb } from '@/shared/types/index.ts';
import { background, clamp } from '../locate/helpers.ts';

/** One color stretch of a bar along the value direction: from (at the baseline's side) to (away from it). */
export interface BarSegment {
  from: number;
  to: number;
  rgb: Rgb;
}

/** A bar: its extent across the value direction, the way it grows (+1 toward larger page coordinates), segments. */
export interface FoundBar {
  across0: number;
  across1: number;
  sign: 1 | -1;
  segments: BarSegment[];
  /** Drawn as an outline on the page (its one segment's color is the outline's). */
  hollow?: boolean;
}

const px = (img: PixelImage, x: number, y: number): Rgb => {
  const i = (clamp(Math.floor(y), 0, img.height - 1) * img.width + clamp(Math.floor(x), 0, img.width - 1)) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
};
const lab = (c: Rgb) => rgbToLab(c);
const dE = (a: Rgb, b: Rgb) => deltaE76(lab(a), lab(b));
const lum = (c: Rgb) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const chroma = (c: Rgb) => Math.max(...c) - Math.min(...c);
// Near-black and gray strokes: outlines, error bars, dashed reference lines, gridlines.
// Not a dark fill (real bar-3's gradients end near black-green and black-brown at the baseline).
const darkLine = (c: Rgb) => lum(c) < 80 && chroma(c) < 20;
const median = (cs: Rgb[]): Rgb => {
  const m = (k: number) => cs.map((c) => c[k]).sort((u, v) => u - v)[cs.length >> 1];
  return [m(0), m(1), m(2)];
};

// A color that is the fill `below` blended with a dark gray (an outline drawn half over the fill, real bar-2's
// rounded bar tops): c = t·below + (1 − t)·gray for some t in 0.2–0.9, the gray under 120. A darker shade of
// another hue (bar-16's stacked pinks) leaves no gray.
const grayMix = (c: Rgb, below: Rgb) => {
  if (dE(c, below) < 8) return false;
  for (let t = 0.2; t <= 0.9; t += 0.05) {
    const g = c.map((v, k) => (v - t * below[k]) / (1 - t));
    if (Math.max(...g) - Math.min(...g) <= 20 && (g[0] + g[1] + g[2]) / 3 < 120 && Math.min(...g) >= -5) return true;
  }
  return false;
};

// A pixel is the plot area's page when it is this close to its color (ΔE76): JPEG noise and anti-aliasing.
const PAGE = 8;
// Two fills differ (a new stacked segment, the next bar) above this ΔE76.
const SAME = 14;

/**
 * The bars standing on (or hanging from) the baseline `base` (page coordinate along `dir`, the value direction)
 * inside the plot area `area`. `signs` are the ways bars may grow from it (−1 up/left, +1 down/right). Runs of
 * fill along a line 4 px (or 2% of the area) off the baseline, split where the color changes and without
 * strokes narrower than a quarter of the widest run, are the bars; pairs of thin strokes of one color with page
 * between are hollow bars. Each bar is walked from there along seven lines across until 3 px of page (walks
 * may run `ext` px past the area's far end: a bar to the top of a clipped axis), and its color stretches are
 * its segments. Dark strokes inside a bar, such as a dashed line across it or a stacked segment's outline,
 * belong to the segment around them.
 */
export function findBars(
  img: PixelImage,
  area: Box,
  dir: 'x' | 'y',
  base: number,
  signs: (1 | -1)[],
  ext = 0,
): FoundBar[] {
  const inset = 2;
  const bg = background(
    img,
    Math.round(area.x0 + inset),
    Math.round(area.y0 + inset),
    Math.round(area.x1 - inset),
    Math.round(area.y1 - inset),
  );
  // Pixel at (across a, value v).
  const at = (a: number, v: number) => (dir === 'y' ? px(img, a, v) : px(img, v, a));
  const [a0, a1] = dir === 'y' ? [area.x0, area.x1] : [area.y0, area.y1];
  const [v0, v1] = dir === 'y' ? [area.y0, area.y1] : [area.x0, area.x1];
  // The plot area's own fill (real bar-8: a pale yellow box inside a white page): the most common color on
  // lines 5% and 15% of the way from the far end from the baseline, which few bars reach, when it holds 30% of
  // each line and both agree. Bars reaching nearly the top (real bar-16) make each line's most common color a
  // different bar's, so the border's color stands.
  const rowMode = (f: number) => {
    const far = signs.includes(-1) ? v0 + f * (v1 - v0) : v1 - f * (v1 - v0);
    const bins = new Map<string, Rgb[]>();
    let total = 0;
    for (let a = Math.ceil(a0 + inset); a < Math.floor(a1 - inset); a++, total++) {
      const c = at(a + 0.5, far);
      const key = c.map((u) => u >> 4).join();
      bins.set(key, [...(bins.get(key) ?? []), c]);
    }
    const common = [...bins.values()].sort((p, q) => q.length - p.length)[0];
    return common && common.length >= 0.3 * total ? median(common) : null;
  };
  const [m5, m15] = [rowMode(0.05), rowMode(0.15)];
  const fill = m5 && m15 && dE(m5, m15) < PAGE ? m5 : null;
  const pageColor = fill ?? bg;
  const page = (c: Rgb) => dE(c, pageColor) < PAGE;
  // (2% off: a baseline estimate 1 px low put a 1% line on the axis line's edge, real bar-14)
  const off = Math.max(4, Math.round(0.02 * (v1 - v0)));
  const bars: FoundBar[] = [];
  for (const sign of signs) {
    const v = Math.round(base + sign * off);
    if (v < v0 || v > v1) continue;
    // Pieces of one color along the scan line.
    // (each pixel against the piece's running mean: grainy fills, real bar-3)
    const pieces: { a0: number; a1: number; rgb: Rgb; dark: boolean; sum: number[] }[] = [];
    for (let a = Math.ceil(a0 + inset); a < Math.floor(a1 - inset); a++) {
      const c = at(a + 0.5, v);
      if (page(c)) continue;
      const last = pieces.at(-1);
      if (last && last.a1 === a && dE(c, last.rgb) < SAME && darkLine(c) === last.dark) {
        last.a1 = a + 1;
        c.forEach((u, k) => (last.sum[k] += u));
        last.rgb = last.sum.map((u) => u / (last.a1 - last.a0)) as Rgb;
        continue;
      }
      pieces.push({ a0: a, a1: a + 1, rgb: c, dark: darkLine(c), sum: [...c] });
    }
    // One odd pixel (a JPEG speck, real bar-3's grainy fill) splits a fill in two: pieces of one color with at
    // most 2 px between are one.
    for (let i = 1; i < pieces.length; i++) {
      let j = i - 1;
      while (j > 0 && pieces[j].a1 - pieces[j].a0 <= 2 && pieces[i].a0 - pieces[j - 1].a1 <= 2) j--;
      const [l, r] = [pieces[j], pieces[i]];
      if (j === i || l.dark || r.dark || r.a0 - l.a1 > 2 || l.a1 - l.a0 < 3 || r.a1 - r.a0 < 3) continue;
      if (dE(l.rgb, r.rgb) >= SAME) continue;
      l.a1 = r.a1;
      l.sum = l.sum.map((u, k) => u + r.sum[k]);
      l.rgb = l.sum.map((u) => u / (l.a1 - l.a0)) as Rgb;
      pieces.splice(j + 1, i - j);
      i = j;
    }
    // Pieces of fill wide enough to be a bar (outlines, error bars and anti-aliased edges are narrower; 0.8% of
    // the area keeps a hollow bar's 3 px outline out, real bar-9).
    const widest = Math.max(0, ...pieces.filter((p) => !p.dark).map((p) => p.a1 - p.a0));
    const minW = Math.max(3, 0.25 * widest, 0.008 * (a1 - a0));
    // A bar filled black or dark gray: when no lighter fill is wide enough, dark pieces are fills too.
    // Two pieces of one color with only page between, each under a quarter of the gap, are a hollow bar's sides
    // (real bar-10's 6 px tan outline), not fills.
    const sides = new Set<(typeof pieces)[number]>();
    const runs: (typeof pieces)[] = [];
    for (const p of pieces) {
      const last = runs.at(-1);
      if (last && last[last.length - 1].a1 === p.a0) last.push(p);
      else runs.push([p]);
    }
    const width = (r: typeof pieces) => r[r.length - 1].a1 - r[0].a0;
    const strongest = (r: typeof pieces) =>
      r.reduce((b, p) => (dE(p.rgb, pageColor) > dE(b.rgb, pageColor) ? p : b)).rgb;
    // (faint specks between, JPEG halos inside a hollow bar, do not separate its sides)
    const marked = runs.filter((r) => dE(strongest(r), pageColor) >= 15);
    for (let i = 0; i + 1 < marked.length; i++) {
      const [p, q] = [marked[i], marked[i + 1]];
      const gap = q[0].a0 - p[p.length - 1].a1;
      if (dE(strongest(p), strongest(q)) < 25 && width(p) < 0.25 * gap && width(q) < 0.25 * gap)
        for (const x of [...p, ...q]) sides.add(x);
    }
    // A grayer strip between two touching fills, darker than both and under half as wide, is their outlines
    // (real bar-11: two touching bars of one color, 8 px of double outline between).
    const between = (p: (typeof pieces)[number]) => {
      const w = p.a1 - p.a0;
      // (anti-aliased pixels may lie between)
      const l = pieces.find((q) => q.a1 <= p.a0 && q.a1 >= p.a0 - 3 && q.a1 - q.a0 > 2 * w);
      const r = pieces.find((q) => q.a0 >= p.a1 && q.a0 <= p.a1 + 3 && q.a1 - q.a0 > 2 * w);
      return (
        !!l &&
        !!r &&
        chroma(p.rgb) < 0.6 * Math.min(chroma(l.rgb), chroma(r.rgb)) + 10 &&
        lum(p.rgb) < Math.min(lum(l.rgb), lum(r.rgb))
      );
    };
    const fills = pieces.filter((p) => p.a1 - p.a0 >= minW && !p.dark && !sides.has(p) && !between(p));
    const wide = fills.length
      ? fills
      : pieces.filter(
          (p) =>
            !sides.has(p) &&
            p.a1 - p.a0 >= Math.max(3, 0.008 * (a1 - a0), 0.25 * Math.max(0, ...pieces.map((q) => q.a1 - q.a0))),
        );
    for (const p of wide) {
      const w = p.a1 - p.a0;
      // Seven walks across. Dots on a bar's top (real bar-14: three on one bar) end its fill early where they
      // lie, and an error bar is another color, so the fill's end is the second farthest; the rest of the
      // segments come from the median of the walks that reach it.
      const walks = [0.1, 0.23, 0.36, 0.5, 0.64, 0.77, 0.9].map((f) => walk(p.a0 + f * w, v, sign));
      const first = (g: BarSegment[]) => (g.length ? Math.abs(g[0].to - base) : 0);
      const target = walks.map(first).sort((s, t) => t - s)[1];
      const clear = walks.filter((g) => g.length && Math.abs(first(g) - target) <= 2);
      clear.sort((s, t) => reach(s) - reach(t));
      // A segment only some walks cross is a hatch line or a marker (real bar-21's vertical hatching).
      const shared = (g: BarSegment) =>
        clear.filter((o) => o.some((h) => dE(h.rgb, g.rgb) < SAME && overlap(h, g))).length;
      const segments = (clear[clear.length >> 1] ?? []).filter((g, k) => k === 0 || 2 * shared(g) >= clear.length);
      if (segments.length) bars.push({ across0: p.a0, across1: p.a1, sign, segments });
    }
    // Hollow bars (real bar-9, bar-15's first bar): two strokes of one color with only page between, neither a
    // filled bar's outline, closed by a top stroke that ends at their sides (gridlines run on past it).
    const strokes: { a0: number; a1: number; rgb: Rgb }[] = [];
    for (const p of pieces) {
      if (wide.includes(p)) continue;
      const last = strokes.at(-1);
      const strong = (c: Rgb) => dE(c, pageColor);
      if (last && last.a1 === p.a0) {
        last.a1 = p.a1;
        if (strong(p.rgb) > strong(last.rgb)) last.rgb = p.rgb;
      } else strokes.push({ a0: p.a0, a1: p.a1, rgb: p.rgb });
    }
    const outline = (q: { a0: number; a1: number }) => wide.some((w) => w.a0 === q.a1 || w.a1 === q.a0);
    for (let i = 0; i + 1 < strokes.length; i++) {
      const [l, r] = [strokes[i], strokes[i + 1]];
      if (outline(l) || outline(r) || dE(l.rgb, r.rgb) >= 25 || r.a0 - l.a1 < minW) continue;
      if (wide.some((w) => w.a0 >= l.a1 && w.a1 <= r.a0)) continue;
      const top = hollowTop(l, r, v, sign);
      if (top === null) continue;
      bars.push({
        across0: l.a0,
        across1: r.a1,
        sign,
        segments: [{ from: base, to: top, rgb: l.rgb }],
        hollow: true,
      });
      i++;
    }
  }
  return bars.sort((s, t) => s.across0 - t.across0);

  // A hollow bar's far end: the middle of the farthest thin stroke met by five walks inside (a walk into a
  // marker or the error bar on the top runs on and is dropped), where page lies just outside the sides and just
  // past the sides' ends. Null otherwise.
  function hollowTop(
    l: { a0: number; a1: number; rgb: Rgb },
    r: { a0: number; a1: number },
    start: number,
    sign: 1 | -1,
  ) {
    const limit = clamp(sign > 0 ? v1 + ext : v0 - ext, 0, (dir === 'y' ? img.height : img.width) - 1);
    const ends: [number, number][] = [];
    const w = r.a0 - l.a1;
    const thick = 2 * (l.a1 - l.a0) + 3;
    for (const a of [l.a1 + 2.5, l.a1 + 0.25 * w, l.a1 + 0.5 * w, l.a1 + 0.75 * w, r.a0 - 2.5]) {
      let v = start;
      while ((sign > 0 ? v < limit : v > limit) && page(at(a, v))) v += sign;
      if (sign > 0 ? v >= limit : v <= limit) continue;
      const hit = v;
      while ((sign > 0 ? v < limit : v > limit) && !page(at(a, v)) && Math.abs(v - hit) <= thick) v += sign;
      // A stroke as thin as the sides; a marker or an error bar from the top runs on.
      if (Math.abs(v - hit) <= thick) ends.push([hit, v - sign]);
    }
    if (!ends.length) return null;
    const [h, e] = ends.reduce((p, q) => (sign * (q[1] - p[1]) > 0 ? q : p));
    const side = (l.a0 + l.a1) / 2;
    const inside = e - sign * 1;
    if (!page(at(l.a0 - 3, inside)) || !page(at(r.a1 + 2, inside)) || !page(at(side, e + sign * 3))) return null;
    // The stroke's middle, where an outlined bar's value is.
    return (h + e + 1) / 2;
  }

  function overlap(g: BarSegment, h: BarSegment) {
    const lo = Math.max(Math.min(g.from, g.to), Math.min(h.from, h.to));
    const hi = Math.min(Math.max(g.from, g.to), Math.max(h.from, h.to));
    return lo < hi;
  }
  function reach(segs: BarSegment[]) {
    return segs.length ? Math.abs(segs[segs.length - 1].to - base) : 0;
  }
  // From the scan line away from the baseline until 3 px of page; color stretches of ≥ 3 px.
  function walk(a: number, start: number, sign: 1 | -1): BarSegment[] {
    const limit = clamp(sign > 0 ? v1 + ext : v0 - ext, 0, (dir === 'y' ? img.height : img.width) - 1);
    const run: Rgb[] = [];
    let pageRun = 0;
    for (let v = start; sign > 0 ? v < limit : v > limit; v += sign) {
      const c = at(a + 0.5, v);
      run.push(c);
      pageRun = page(c) ? pageRun + 1 : 0;
      if (pageRun >= 3) break;
    }
    run.length -= Math.min(run.length, pageRun);
    const segs: { i0: number; i1: number; cols: Rgb[] }[] = [];
    let i = 0;
    while (i < run.length) {
      const c = run[i];
      // A stroke stays with the segment it lies in.
      if (darkLine(c) && segs.length && !darkLine(segs[segs.length - 1].cols[0])) {
        i++;
        continue;
      }
      // A new color starts a segment once it holds for 3 px.
      const last = segs.at(-1);
      const ref = last && median(last.cols.slice(-8));
      if (last && ref && dE(c, ref) < SAME) {
        last.cols.push(c);
        last.i1 = i + 1;
        i++;
        continue;
      }
      let k = i;
      while (k < run.length && k - i < 3 && dE(run[k], c) < SAME) k++;
      if (k - i >= 3 || !last) {
        if (last) last.i1 = Math.max(last.i1, i);
        segs.push({ i0: i, i1: k, cols: run.slice(i, k) });
        i = k;
      } else i++;
    }
    // The page stops a bar at its last non-page pixel; the segments meet where the color changes.
    // One fill on both sides of a short stretch is one segment (a dot or a stroke on the bar, real bar-14);
    // stacked bars do not repeat a color.
    for (let k = 0; k + 2 < segs.length; k++) {
      const [a, b, c] = [segs[k], segs[k + 1], segs[k + 2]];
      if (dE(median(a.cols), median(c.cols)) >= SAME || b.i1 - b.i0 > 0.25 * (c.i1 - a.i0)) continue;
      a.cols.push(...c.cols);
      a.i1 = c.i1;
      segs.splice(k + 1, 2);
      k--;
    }
    // A thin, dark last stretch is the bar's outline on its end (real bar-21's navy), not a segment; a stacked
    // bar's thin top segment is a fill (real bar-16).
    const lastSeg = segs.at(-1);
    if (segs.length > 1 && lastSeg && lastSeg.i1 - lastSeg.i0 <= Math.max(6, 0.08 * run.length)) {
      const [c, below] = [median(lastSeg.cols), median(segs[segs.length - 2].cols)];
      if ((lum(c) < lum(below) - 40 && (chroma(c) < 40 || lum(c) < 70)) || grayMix(c, below)) segs.pop();
    }
    for (let k = 0; k < segs.length - 1; k++) segs[k].i1 = segs[k + 1].i0;
    if (segs.length) segs[segs.length - 1].i1 = run.length;
    // Pixel v = start + sign·i covers [v, v + 1); the first segment reaches back to the baseline.
    const edge = (i: number) => (sign > 0 ? start + i : start - i + 1);
    return segs.map((s) => ({ from: s.i0 === 0 ? base : edge(s.i0), to: edge(s.i1), rgb: median(s.cols) }));
  }
}

/** Bars' segments of one color (ΔE76 under `tol`) as boxes in page coordinates, across × along. */
export function segmentBoxes(bars: FoundBar[], rgb: Rgb, dir: 'x' | 'y', tol = 18): (Box & { hollow?: boolean })[] {
  const out: (Box & { hollow?: boolean })[] = [];
  for (const b of bars)
    for (const s of b.segments) {
      if (dE(s.rgb, rgb) >= tol) continue;
      const [lo, hi] = s.from < s.to ? [s.from, s.to] : [s.to, s.from];
      const box =
        dir === 'y'
          ? { x0: b.across0, x1: b.across1, y0: lo, y1: hi }
          : { y0: b.across0, y1: b.across1, x0: lo, x1: hi };
      out.push(b.hollow ? { ...box, hollow: true } : box);
    }
  return out;
}

/** The distinct fill colors of the bars' segments, in order of first appearance across (ΔE76 ≥ `tol` apart). */
export function barColors(bars: FoundBar[], tol = 18): Rgb[] {
  const out: Rgb[] = [];
  for (const b of bars) for (const s of b.segments) if (!out.some((c) => dE(c, s.rgb) < tol)) out.push(s.rgb);
  return out;
}
