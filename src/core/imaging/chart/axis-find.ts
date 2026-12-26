// Finding a chart's axes from a rough box around its plot area (an LLM agent's guess): the axis lines (long
// dark straight strokes near the box's edges, including matplotlib's top and right frame spines), their tick
// marks, and the text box of the label beside each major mark. Everything here is in chart coordinates (pixel
// i covers [i, i + 1)), unlike axis-lines.ts, whose pixel middles are at i: axisTicks converts both ways.

import type { AxisSide, Box, PixelImage, Point, Rgb } from '@/shared/types/index.ts';
import { background, clamp, INK, NEUTRAL, STRONG } from '../locate/helpers.ts';
import { type AxisTickMark, findAxisTickMarks, framed, strokes } from './axis-lines.ts';
import { agreeing, runStroke } from './snap-point.ts';

/** An axis line in chart coordinates: `at` is its middle across, from..to its extent along, width across. */
export interface FoundAxisLine {
  side: AxisSide;
  at: number;
  from: number;
  to: number;
  width: number;
}

/** A major tick's label: the mark's position along the axis, where it meets the line, and the text's box. */
export interface AxisTickLabel {
  mark: number;
  pos: Point;
  box: Box | null;
}

const SIDES: AxisSide[] = ['bottom', 'left', 'top', 'right'];
const isHorizontal = (side: AxisSide) => side === 'bottom' || side === 'top';
// +1 when away from the plot area is toward larger page coordinates.
const outwardSign = (side: AxisSide) => (side === 'bottom' || side === 'right' ? 1 : -1);

// An axis line covers at least this share of the box's side (the box may be ~5% off; a broken axis leaves a
// gap; the longest bar of a horizontal bar chart reached 69%).
const MIN_COVER = 0.75;
// Thickest axis line, px, on an image up to 2000 px; more on larger ones (real bar-20: 15 px at 4162 px).
const MAX_WIDTH = 8;

// Bits of bandFlags: the pixel is ink; page is near it before (smaller `a`) or after it.
const INKED = 1;
const PAGE_BEFORE = 2;
const PAGE_AFTER = 4;

interface Band {
  u0: number;
  u1: number;
  a0: number;
  a1: number;
  /** How far across to look for the page, px. */
  reach: number;
  /** Ink too, where it is not dark. */
  gray: (u: number, a: number) => boolean;
  darkness: (u: number, a: number) => number;
  bright: (u: number, a: number) => number;
}

/**
 * The bits of each pixel of a band (0 when it is not ink), as a lookup. The page is near when a pixel within
 * `reach` is STRONG less dark or STRONG brighter: a sliding minimum, so the cost does not grow with the reach.
 */
function bandFlags({ u0, u1, a0, a1, reach, gray, darkness, bright }: Band): (u: number, a: number) => number {
  const n = a1 - a0 + 1;
  const out = new Uint8Array((u1 - u0 + 1) * n);
  const len = n + 2 * reach;
  const dark = new Float64Array(len);
  const dim = new Float64Array(len); // minus the brightness, so that both are minima
  const darkMin = slidingMin(len, reach);
  const dimMin = slidingMin(len, reach);
  for (let u = u0; u <= u1; u++) {
    for (let i = 0; i < len; i++) {
      dark[i] = darkness(u, a0 - reach + i);
      dim[i] = -bright(u, a0 - reach + i);
    }
    const darkFrom = darkMin(dark);
    const dimFrom = dimMin(dim);
    for (let a = a0; a <= a1; a++) {
      const i = a - a0 + reach;
      if (dark[i] <= STRONG && !gray(u, a)) continue;
      const d = dark[i] - STRONG;
      const b = dim[i] - STRONG;
      let f = INKED;
      if (darkFrom(i - reach) <= d || dimFrom(i - reach) <= b) f |= PAGE_BEFORE;
      if (darkFrom(i + 1) <= d || dimFrom(i + 1) <= b) f |= PAGE_AFTER;
      out[(u - u0) * n + a - a0] = f;
    }
  }
  return (u, a) => out[(u - u0) * n + a - a0];
}

// The minimum of any `w` values in a row, in constant time: running minima from the start and from the end of
// each block of `w`, since a window is the end of one block and the start of the next (van Herk).
function slidingMin(len: number, w: number) {
  const pre = new Float64Array(len);
  const suf = new Float64Array(len);
  return (v: Float64Array) => {
    for (let i = 0; i < len; i++) pre[i] = i % w ? Math.min(pre[i - 1], v[i]) : v[i];
    for (let i = len - 1; i >= 0; i--) suf[i] = (i + 1) % w && i + 1 < len ? Math.min(suf[i + 1], v[i]) : v[i];
    return (from: number) => Math.min(suf[from], pre[from + w - 1]);
  };
}

/**
 * The axis lines around a rough plot-area box: for each side, the line across the band within 12% of the box's
 * size (at least 12 px) of that edge with the most line stroke along the box's side (extended by 10% at each
 * end), if it covers at least 75% of it. Line stroke is dark and darker than the page a little way to either
 * side, so the fill of gray bars standing on an axis is not part of it. A top or right line must also run
 * along the same stretch as the bottom or left line when that exists (a bar's side or edge is shorter):
 * that is how matplotlib's frame spines (with no tick marks) are told from bars. Sides without a line are
 * left out.
 */
export function findAxisLines(img: PixelImage, box: Box): Partial<Record<AxisSide, FoundAxisLine>> {
  const W = box.x1 - box.x0;
  const H = box.y1 - box.y0;
  const pad = 0.15 * Math.max(W, H) + 16;
  const bx0 = clamp(Math.floor(box.x0 - pad), 0, img.width - 1);
  const by0 = clamp(Math.floor(box.y0 - pad), 0, img.height - 1);
  const bg = background(
    img,
    bx0,
    by0,
    clamp(Math.ceil(box.x1 + pad), bx0 + 1, img.width),
    clamp(Math.ceil(box.y1 + pad), by0 + 1, img.height),
  );
  const S = strokes(img, bg);
  const maxW = Math.max(MAX_WIDTH, Math.ceil(Math.max(img.width, img.height) / 250));
  const out: Partial<Record<AxisSide, FoundAxisLine>> = {};
  for (const side of SIDES) {
    const horizontal = isHorizontal(side);
    const L = horizontal ? W : H;
    const [e0, e1] = horizontal ? [box.x0, box.x1] : [box.y0, box.y1];
    const limit = horizontal ? img.width - 1 : img.height - 1;
    const u0 = clamp(Math.round(e0 - 0.1 * L), 0, limit);
    const u1 = clamp(Math.round(e1 + 0.1 * L), 0, limit);
    const edge = { bottom: box.y1, top: box.y0, left: box.x0, right: box.x1 }[side];
    const band = Math.max(12, 0.12 * (horizontal ? H : W));
    const darkness = framed(horizontal, S.darkness);
    // Brightness, for a page darker than the plot area (bar-1: a gray frame between a gray page and a white
    // plot, where the white reads as "dark" next to the gray page).
    const bright = framed(horizontal, (x, y) => {
      const i = (clamp(y, 0, img.height - 1) * img.width + clamp(x, 0, img.width - 1)) * 4;
      return (img.data[i] + img.data[i + 1] + img.data[i + 2]) / 3;
    });
    // Dark against the page, or gray or near-black (navy axes: real bar-3, bar-21) and darker than both sides by
    // STRONG (the page estimate may fall between a gray page and a white plot area).
    const gray = framed(horizontal, (x, y) => {
      const i = (clamp(y, 0, img.height - 1) * img.width + clamp(x, 0, img.width - 1)) * 4;
      const c = [img.data[i], img.data[i + 1], img.data[i + 2]];
      const lum = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
      return Math.max(...c) - Math.min(...c) < NEUTRAL || lum < 70 ? 1 : 0;
    });
    // For every pixel of the band: is it ink, and is the page (paler by STRONG, or lighter) within the thickest
    // line's reach on either side? Read once, a column across the band at a time: asking pixel by pixel took
    // seconds on large images.
    const [a0, a1] = [Math.round(edge - band), Math.round(edge + band)];
    const flags = bandFlags({
      u0,
      u1: u1 + 3, // the runs below look 3 px ahead
      a0: a0 - maxW - 1,
      a1: a1 + maxW + 1,
      reach: maxW + 1,
      gray: (u, a) => gray(u, a) === 1,
      darkness,
      bright,
    });
    const stroke = (u: number, a: number) => flags(u, a) === (INKED | PAGE_BEFORE | PAGE_AFTER);
    // On the line where a tick mark leaves it (page on one side only): thick marks on a log axis, 6 px every
    // few dozen, cut its cover and its runs into pieces (real bar-20).
    const onLine = (u: number, a: number) => flags(u, a) > INKED;
    const pageInside = outwardSign(side) === 1 ? PAGE_BEFORE : PAGE_AFTER;
    // A tick mark ends within this (findAxisTickMarks): a darker page beside a white plot area does not.
    const markLen = Math.max(12, Math.round(0.08 * L)) + maxW + 1;
    const endsOutside = (u: number, a: number) => {
      const d = darkness(u, a) - STRONG;
      const b = bright(u, a) + STRONG;
      for (let k = 1; k <= markLen; k++) {
        const out = a + outwardSign(side) * k;
        if (darkness(u, out) <= d || bright(u, out) >= b) return true;
      }
      return false;
    };
    const cover = (a: number) => {
      let n = 0;
      let k = 0;
      for (let u = u0; u <= u1; u++) {
        if (stroke(u, a)) n++;
        else if (onLine(u, a)) {
          // Page on the plot's side: an outward tick mark (real bar-20's right panel, ticks on over half the
          // axis). Page only outside: an inward mark, or a bar's fill against its side.
          if (flags(u, a) & pageInside && endsOutside(u, a)) n++;
          else k++;
        }
      }
      // Those count only up to a quarter of the rest: a bar's side with its fill on one side is not a line.
      return n + Math.min(k, 0.25 * n);
    };
    const covers: [number, number][] = [];
    for (let a = a0; a <= a1; a++) covers.push([a, cover(a)]);
    const most = Math.max(0, ...covers.map(([, c]) => c));
    if (most < MIN_COVER * L) continue;
    // The outermost line nearly as long as the longest: a hollow bar's side as long as the axis can win by the
    // few rows where tick marks darken the axis' outer side (real bar-10, bar-15).
    const out0 = outwardSign(side);
    let [best, bestCover] = [-1, 0];
    for (const [a, c] of covers) if (c >= 0.9 * most && (best < 0 || (a - best) * out0 > 0)) [best, bestCover] = [a, c];
    // Its column of most cover (a line 2–3 px wide covers its neighbours nearly as much).
    for (const [a, c] of covers) if (Math.abs(a - best) <= maxW && c > bestCover) [best, bestCover] = [a, c];
    let lo = best;
    let hi = best;
    while (hi - lo < maxW && cover(lo - 1) >= 0.5 * bestCover) lo--;
    while (hi - lo < maxW && cover(hi + 1) >= 0.5 * bestCover) hi++;
    // Along the line: the runs of stroke on its middle line (gaps of 2 px bridged) longer than 8% of the side;
    // shorter runs are text touching the line's ends (a tick label beside the corner).
    const mid = Math.round((lo + hi) / 2);
    const runs: [number, number][] = [];
    for (let u = u0; u <= u1; u++) {
      if (!stroke(u, mid)) continue;
      let v = u;
      while (v + 1 <= u1 && (onLine(v + 1, mid) || onLine(v + 2, mid) || onLine(v + 3, mid))) v++;
      if (v - u + 1 >= 0.08 * L) runs.push([u, v]);
      u = v;
    }
    if (!runs.length) continue;
    const [r0, r1] = [runs[0][0], runs[runs.length - 1][1]];
    const opposite = { top: out.bottom, right: out.left, bottom: undefined, left: undefined }[side];
    const tol = Math.max(6, 0.03 * L);
    if (opposite && (Math.abs(opposite.from - r0) > tol || Math.abs(opposite.to - (r1 + 1)) > tol)) continue;
    // Across: the stroke's middle on each line along it (runEdge: exact for anti-aliased lines, and blind to
    // a bar's fill on one side), as the value most lines agree on (tick marks touch only a few).
    const px = (u: number, a: number): Rgb => {
      const [x, y] = horizontal ? [u, a] : [a, u];
      const i = (clamp(y, 0, img.height - 1) * img.width + clamp(x, 0, img.width - 1)) * 4;
      return [img.data[i], img.data[i + 1], img.data[i + 2]];
    };
    const mids: number[] = [];
    const edges: number[] = [];
    for (let u = r0; u <= r1; u += Math.max(1, Math.floor((r1 - r0) / 300))) {
      const run: Rgb[] = [];
      for (let a = lo - 3; a <= hi + 3; a++) run.push(px(u, a));
      const s = runStroke(run);
      if (s !== null) (s.width > 0 ? mids : edges).push(lo - 3 + s.at);
    }
    // Lines where it reads as a stroke between page on both sides: on a line through a tick mark the run starts
    // in ink and reads one edge (real bar-20's log axis, marks on most lines).
    const at = agreeing(mids.length >= 5 ? mids : [...mids, ...edges])?.value ?? (lo + hi + 1) / 2;
    out[side] = { side, at, from: r0, to: r1 + 1, width: hi - lo + 1 };
  }
  return out;
}

/**
 * The box between the axis lines' middles (the plot area), from whichever lines were found; null without a
 * horizontal and a vertical one. A side without a line ends where the other lines end, less half their width
 * (axis lines run on by half their width to meet in a square corner).
 */
export function plotAreaOf(lines: Partial<Record<AxisSide, FoundAxisLine>>): Box | null {
  const h = lines.bottom ?? lines.top;
  const v = lines.left ?? lines.right;
  if (!h || !v) return null;
  return {
    x0: lines.left?.at ?? h.from + h.width / 2,
    x1: lines.right?.at ?? h.to - h.width / 2,
    y0: lines.top?.at ?? v.from + v.width / 2,
    y1: lines.bottom?.at ?? v.to - v.width / 2,
  };
}

// The line in axis-lines' pixel-index frame (middles at i).
const indexLine = (line: FoundAxisLine) => ({ side: line.side, at: line.at - 0.5, from: line.from, to: line.to - 1 });

/** Tick marks on a found axis line (findAxisTickMarks), with positions along it in chart coordinates. */
export function axisTicks(img: PixelImage, line: FoundAxisLine): { marks: AxisTickMark[]; outward: boolean } {
  const { marks, outward } = findAxisTickMarks(img, indexLine(line));
  return { marks: marks.map((m) => ({ ...m, pos: m.pos + 0.5 })), outward };
}

/**
 * The label beside each major tick mark (marks in chart coordinates, as axisTicks gives them): the nearest
 * group of ink just outside the mark (below a bottom axis, left of a left one, ...), within half the marks'
 * spacing along the axis. Glyphs within 7 px along x and 3 px along y join one label (a space,
 * a superscript, a minus sign). box is null when nothing is there.
 */
export function findAxisTickLabels(img: PixelImage, line: FoundAxisLine, marks: AxisTickMark[]): AxisTickLabel[] {
  const horizontal = isHorizontal(line.side);
  const out = outwardSign(line.side);
  const majors = marks.filter((m) => m.major).map((m) => m.pos);
  if (!majors.length) return [];
  const gaps = majors
    .slice(1)
    .map((p, i) => p - majors[i])
    .sort((a, b) => a - b);
  const spacing = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 80;
  const half = Math.max(8, spacing / 2);
  const x0 = clamp(Math.floor(horizontal ? line.from - spacing : line.at - 120), 0, img.width - 1);
  const y0 = clamp(Math.floor(horizontal ? line.at - 120 : line.from - spacing), 0, img.height - 1);
  const bg = background(
    img,
    x0,
    y0,
    clamp(Math.ceil(horizontal ? line.to + spacing : line.at + 120), x0 + 1, img.width),
    clamp(Math.ceil(horizontal ? line.at + 120 : line.to + spacing), y0 + 1, img.height),
  );
  const S = strokes(img, bg);
  const ink = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return false;
    const i = (y * img.width + x) * 4;
    const d = img.data;
    return Math.max(Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2])) > INK;
  };
  // Pixel (u along, a across) in page pixels.
  const toXY = (u: number, a: number): [number, number] => (horizontal ? [u, a] : [a, u]);
  // First pixel past the line's outer edge.
  const outer = out > 0 ? Math.ceil(line.at + line.width / 2) : Math.floor(line.at - line.width / 2) - 1;
  const depth = horizontal ? 70 : 140;
  // Longest tick mark skipped: more on large images (real bar-20: 31 px at 4162 px).
  const maxMark = Math.max(20, Math.ceil(Math.max(img.width, img.height) / 130));
  return majors.map((pos) => {
    const at: Point = horizontal ? { x: pos, y: line.at } : { x: line.at, y: pos };
    // Past the tick mark itself (it may point inward: then nothing to skip).
    const um = Math.floor(pos);
    let a = outer;
    for (let k = 0; k < maxMark; k++) {
      const hit = [-1, 0, 1].some((du) => S.dark(...toXY(um + du, a)));
      if (!hit) break;
      a += out;
    }
    const aStart = a + out;
    // Ink in the window as a list of pixels, grouped by closeness.
    const uLo = Math.floor(pos - half);
    const uHi = Math.ceil(pos + half);
    const px: [number, number][] = [];
    for (let k = 0; k < depth; k++)
      for (let u = uLo; u <= uHi; u++) {
        const [x, y] = toXY(u, aStart + out * k);
        if (ink(x, y)) px.push([x, y]);
      }
    if (!px.length) return { mark: pos, pos: at, box: null };
    const key = (x: number, y: number) => y * img.width + x;
    const index = new Map<number, number>();
    px.forEach(([x, y], i) => index.set(key(x, y), i));
    const group = new Int32Array(px.length).fill(-1);
    const boxes: Box[] = [];
    for (let i = 0; i < px.length; i++) {
      if (group[i] >= 0) continue;
      const g = boxes.length;
      const b = { x0: px[i][0], y0: px[i][1], x1: px[i][0], y1: px[i][1] };
      group[i] = g;
      const stack = [i];
      while (stack.length) {
        const [x, y] = px[stack.pop() as number];
        b.x0 = Math.min(b.x0, x);
        b.x1 = Math.max(b.x1, x);
        b.y0 = Math.min(b.y0, y);
        b.y1 = Math.max(b.y1, y);
        for (let dy = -3; dy <= 3; dy++)
          for (let dx = -7; dx <= 7; dx++) {
            const j = index.get(key(x + dx, y + dy));
            if (j !== undefined && group[j] < 0) {
              group[j] = g;
              stack.push(j);
            }
          }
      }
      boxes.push(b);
    }
    // The group nearest the mark: along, its distance from the mark (0 over it); across, from the line.
    const score = (b: Box) => {
      const [bu0, bu1, ba0, ba1] = horizontal ? [b.x0, b.x1 + 1, b.y0, b.y1 + 1] : [b.y0, b.y1 + 1, b.x0, b.x1 + 1];
      const along = pos < bu0 ? bu0 - pos : pos > bu1 ? pos - bu1 : 0;
      const across = out > 0 ? ba0 - aStart : aStart + 1 - ba1;
      return along * 2 + Math.max(0, across);
    };
    const best = boxes.reduce((p, b) => (score(b) < score(p) ? b : p));
    if (score(best) > half * 2 + depth) return { mark: pos, pos: at, box: null };
    return { mark: pos, pos: at, box: { x0: best.x0, y0: best.y0, x1: best.x1 + 1, y1: best.y1 + 1 } };
  });
}

/** A long straight stroke: horizontal (`at` = y) or vertical (`at` = x), from..to along it, in chart px. */
interface LongLine {
  at: number;
  from: number;
  to: number;
}

/** The plot area from the axes' L over a rough chart box (the longest of findAxisFrames), or null. */
export function findAxisFrame(img: PixelImage, box: Box): Box | null {
  return findAxisFrames(img, box)[0] ?? null;
}

/**
 * Plot areas from the axes' L, searched over `box`: for when the decision model's plot-area box is wrong (real
 * Jev boxed a fifth of bar-6's plot area, or a random spot of it). Per column and row every stroke (dark,
 * page within the line width on both sides, or on one side where a tick mark leaves it, gaps of 2 px bridged)
 * at least `minLen` long (35% of the box by default); each vertical and horizontal pair meeting at the lower left
 * (within 3% of the longer line and 6 px, or crossing or stopping short by up to 6%) makes a box from the
 * vertical's top to the horizontal's right end. Longest pairs first.
 */
export function findAxisFrames(img: PixelImage, box: Box, minLen?: { w: number; h: number }): Box[] {
  const x0 = clamp(Math.floor(box.x0), 0, img.width - 1);
  const y0 = clamp(Math.floor(box.y0), 0, img.height - 1);
  const x1 = clamp(Math.ceil(box.x1), x0 + 1, img.width);
  const y1 = clamp(Math.ceil(box.y1), y0 + 1, img.height);
  const bg = background(img, x0, y0, x1, y1);
  const S = strokes(img, bg);
  const offPage = (x: number, y: number) => {
    const i = (y * img.width + x) * 4;
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return false;
    return Math.abs(img.data[i] - bg[0]) + Math.abs(img.data[i + 1] - bg[1]) + Math.abs(img.data[i + 2] - bg[2]) > 30;
  };
  const maxW = Math.max(MAX_WIDTH, Math.ceil(Math.max(img.width, img.height) / 250));
  // A line pixel: dark, with a pixel lighter by STRONG within the line width on both sides across.
  // 2 with page on both sides, 1 on one side only (where a tick mark leaves the line).
  const thin = (x: number, y: number, dx: number, dy: number) => {
    if (!S.dark(x, y)) return 0;
    const d = S.darkness(x, y) - STRONG;
    const side = (s: number) => {
      for (let k = 1; k <= maxW + 1; k++) if (S.darkness(x + s * k * dx, y + s * k * dy) <= d) return true;
      return false;
    };
    return side(-1) && side(1) ? 2 : side(-1) || side(1) ? 1 : 0;
  };
  const longest = (vertical: boolean): LongLine[] => {
    const [a0, a1, u0, u1] = vertical ? [x0, x1, y0, y1] : [y0, y1, x0, x1];
    const min = vertical ? (minLen?.h ?? 0.35 * (u1 - u0)) : (minLen?.w ?? 0.35 * (u1 - u0));
    const out: (LongLine & { n: number })[] = [];
    // Lines still growing across (2–3 px wide lines become one line at their middle).
    let open: (LongLine & { n: number })[] = [];
    for (let a = a0; a < a1; a++) {
      // Every run long enough, not only the longest: panels side by side put their axes on one row (bar-20).
      const runs: LongLine[] = [];
      let start = -1;
      let gap = 0;
      for (let u = u0; u <= u1; u++) {
        const on = u < u1 ? (vertical ? thin(a, u, 1, 0) : thin(u, a, 0, 1)) : 0;
        // A run starts on a line pixel with page on both sides and goes on through tick marks, and across a
        // dark line crossing it as wide as an axis line (real bar-2: the bars' outlines run on below the axis).
        if (on === 2 || (on === 1 && start >= 0)) {
          if (start < 0) start = u;
          gap = 0;
        } else if (
          start >= 0 &&
          (++gap > (u < u1 && (vertical ? S.dark(a, u) : S.dark(u, a)) ? maxW : 2) || u === u1)
        ) {
          const end = u - gap + 1;
          if (end - start >= 3) runs.push({ at: a + 0.5, from: start, to: end });
          start = -1;
          gap = 0;
        }
      }
      // Pieces of one line with something drawn over it between them are one line (real bar-2: bars standing
      // on the x axis, their outlines blended into it).
      for (let i = runs.length - 1; i > 0; i--) {
        const [l, r] = [runs[i - 1], runs[i]];
        // Covered: off the page on the line and over a solid width to one side (a bar, not a title's glyphs).
        const at = (u: number, k: number) => (vertical ? offPage(a + k, u) : offPage(u, a + k));
        const solid = (u: number, sgn: number) => {
          for (let k = 2; k <= 2 * maxW; k += 2) if (!at(u, sgn * k)) return false;
          return true;
        };
        let covered = true;
        for (let u = l.to; u < r.from && covered; u++) covered = at(u, 0) && (solid(u, -1) || solid(u, 1));
        if (covered) {
          l.to = r.to;
          runs.splice(i, 1);
        }
      }
      for (let i = runs.length - 1; i >= 0; i--) if (runs[i].to - runs[i].from < min) runs.splice(i, 1);
      const next: typeof open = [];
      for (const r of runs) {
        const last = open.find(
          (l) => r.at - l.at <= 1.5 + (l.n - 1) / 2 && Math.abs(l.from - r.from) <= 3 && Math.abs(l.to - r.to) <= 3,
        );
        if (last && !next.includes(last)) {
          last.at = (last.at * last.n + r.at) / (last.n + 1);
          last.n++;
          last.from = Math.min(last.from, r.from);
          last.to = Math.max(last.to, r.to);
          next.push(last);
        } else {
          const line = { ...r, n: 1 };
          out.push(line);
          next.push(line);
        }
      }
      open = next;
    }
    return out;
  };
  // A bar's edge, not an axis: fill all along its inner side (right of a vertical, above a horizontal).
  const vs = longest(true);
  if (!vs.length) return [];
  const hs = longest(false);
  const pairs: { b: Box; len: number }[] = [];
  for (const v of vs)
    for (const h of hs) {
      // Within 3% of the longer line (6 px at least) at the lower left; an x axis may run on past the y axis
      // to the left, or the y axis below the x axis, by 6% (crossing axes, bar-20's middle panel).
      const tol = Math.max(6, 0.03 * Math.max(v.to - v.from, h.to - h.from));
      // (or stop short of each other by as much: R's axes, real bar-6)
      const dx = v.at - h.from;
      const dy = v.to - h.at;
      const [gx, gy] = [Math.max(tol, 0.06 * (h.to - h.from)), Math.max(tol, 0.06 * (v.to - v.from))];
      if (Math.abs(dx) > gx || Math.abs(dy) > gy) continue;
      pairs.push({ b: { x0: v.at, y0: v.from, x1: h.to, y1: h.at }, len: v.to - v.from + h.to - h.from });
    }
  return pairs.sort((p, q) => q.len - p.len).map((p) => p.b);
}
