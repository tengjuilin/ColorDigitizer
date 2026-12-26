// Chart axes in page pixels: the axis line near a clicked point and its tick marks, so the Plot tool can snap a
// calibration point onto a tick. Positions are pixel indices (a pixel's middle is its index, as readPixel rounds),
// fractional where a line or mark is anti-aliased over two pixels. Axis lines and tick marks are gray strokes
// much darker than the page (`stroke` in core/locate): colored data and pale grid lines are not.

import { onWhite } from 'colormeris';
import type { AxisSide, PixelImage, Point, Rgb } from '@/shared/types/index.ts';
import { background, clamp, mean, NEUTRAL, STRONG } from '../locate/helpers.ts';

/** An axis line: its side, its middle across it (page y for bottom/top) and its extent along it. */
export interface AxisLine {
  side: AxisSide;
  at: number;
  from: number;
  to: number;
}

/** A tick mark on an axis: its middle along the axis (page x for bottom/top), and whether it is a major one. */
export interface AxisTickMark {
  pos: number;
  major: boolean;
}

// Thickest axis line, px: a 1.5 pt line at 4 px/pt (a page rendered at twice the heatmap scale) is 6. More on
// images over 2000 px (real bar-20: 15 px at 4162 px).
const MAX_LINE = 8;
const maxLine = (img: PixelImage) => Math.max(MAX_LINE, Math.ceil(Math.max(img.width, img.height) / 250));
// Nearest tick marks of a length class closer than this share of their usual spacing are not tick marks (the
// strokes of text touching the line); log minor ticks come no closer than 0.58 of their median spacing.
const CROWDED = 0.3;

const isHorizontal = (side: AxisSide) => side === 'bottom' || side === 'top';
// +1 when away from the plot area is toward larger page coordinates.
const outward = (side: AxisSide) => (side === 'bottom' || side === 'right' ? 1 : -1);

// How far a pixel's gray is from the page's (0 for tinted pixels: data, not strokes), and whether that makes
// it a stroke. Off-image pixels are page. Reads the buffer directly: the scans below touch every pixel of
// bands along the axes.
export function strokes(img: PixelImage, bg: Rgb) {
  const d = img.data;
  const bgm = mean(bg);
  const darkness = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return 0;
    const i = (y * img.width + x) * 4;
    const a = d[i + 3] / 255;
    const r = a < 1 ? onWhite(d[i], a) : d[i];
    const g = a < 1 ? onWhite(d[i + 1], a) : d[i + 1];
    const b = a < 1 ? onWhite(d[i + 2], a) : d[i + 2];
    // Gray, or near black whatever its hue (navy axes and ticks: real bar-3, bar-21).
    if (Math.max(r, g, b) - Math.min(r, g, b) >= NEUTRAL && 0.299 * r + 0.587 * g + 0.114 * b >= 70) return 0;
    return Math.abs((r + g + b) / 3 - bgm);
  };
  return { darkness, dark: (x: number, y: number) => darkness(x, y) > STRONG };
}

type Strokes = ReturnType<typeof strokes>;

// Pixel access in an axis' frame: u along the axis, a across it.
export const framed = (horizontal: boolean, f: (x: number, y: number) => number) => (u: number, a: number) =>
  horizontal ? f(u, a) : f(a, u);

// Share of samples over u in [u0, u1] where line `a` is dark, and its mean darkness.
function lineShare(S: Strokes, horizontal: boolean, a: number, u0: number, u1: number) {
  const dark = framed(horizontal, (x, y) => (S.dark(x, y) ? 1 : 0));
  const darkness = framed(horizontal, S.darkness);
  const step = Math.max(1, Math.floor((u1 - u0) / 400));
  let k = 0;
  let sum = 0;
  let t = 0;
  for (let u = Math.round(u0); u <= u1; u += step, t++) {
    k += dark(u, a);
    sum += darkness(u, a);
  }
  return { share: t ? k / t : 0, darkness: t ? sum / t : 0 };
}

// The rows (or columns) an axis line covers across it, lo..hi, from its middle `at`: lines where at least
// half of the extent is dark stroke. Without such a line (a gap in the middle, or no line), the line at `at`.
function lineExtent(img: PixelImage, line: AxisLine, reach: number) {
  const horizontal = isHorizontal(line.side);
  const u0 = Math.min(line.from, line.to);
  const u1 = Math.max(line.from, line.to);
  const [x0, x1, y0, y1] = horizontal
    ? [u0 - 4, u1 + 4, line.at - reach, line.at + reach]
    : [line.at - reach, line.at + reach, u0 - 4, u1 + 4];
  const wx0 = clamp(Math.round(x0), 0, img.width - 1);
  const wy0 = clamp(Math.round(y0), 0, img.height - 1);
  const bg = background(
    img,
    wx0,
    wy0,
    clamp(Math.round(x1), wx0 + 1, img.width),
    clamp(Math.round(y1), wy0 + 1, img.height),
  );
  const S = strokes(img, bg);
  const share = (a: number) => lineShare(S, horizontal, a, u0, u1).share;
  const c = Math.round(line.at);
  let mid = c;
  for (const a of [c - 1, c + 1]) if (share(a) > share(mid)) mid = a;
  let lo = mid;
  let hi = mid;
  if (share(mid) >= 0.5) {
    // One pixel at a time on the side with more stroke, and not into dense tick marks (a log axis: they cover
    // over half its columns, real bar-20).
    const need = Math.max(0.5, 0.8 * share(mid));
    while (hi - lo < maxLine(img)) {
      const [l, h] = [share(lo - 1), share(hi + 1)];
      if (Math.max(l, h) < need) break;
      if (h > l) hi++;
      else lo--;
    }
  }
  return { S, bg, lo, hi, u0, u1, horizontal };
}

/**
 * Tick marks on an axis line: short dark strokes perpendicular to it that touch it, at least 2 px long and
 * no longer than 5% of the axis (at least 12 px; a bar outline or a grid line runs on), and thin along it.
 * Both sides are read; the side with more marks wins (`outward`: away from the plot area; ticks that cross
 * the line count on both). When the marks come in two lengths, the longer are major. In each length class
 * marks crowded far closer than their usual spacing are dropped (strokes of text touching the line).
 */
export function findAxisTickMarks(img: PixelImage, line: AxisLine): { marks: AxisTickMark[]; outward: boolean } {
  const len = Math.abs(line.to - line.from);
  // (Nature-style panels upscaled: 22 px marks on a 420 px axis, real bar-14)
  const maxLen = Math.max(12, Math.round(0.08 * len));
  const { S, lo, hi, u0, u1, horizontal } = lineExtent(img, line, maxLen + 6);
  const dark = framed(horizontal, (x, y) => (S.dark(x, y) ? 1 : 0));
  const darkness = framed(horizontal, S.darkness);
  const maxW = Math.max(4, 2 * (hi - lo + 1) + 1);
  // Past the line's ends by a mark's width: the line found may stop short of the end marks (real bar-2: its
  // 7 px end ticks were cut in half, 1.5–2 px off).
  const a0 = Math.floor(u0) - maxW;
  const a1 = Math.ceil(u1) + maxW;
  const onLine = (u: number) => {
    for (let a = lo; a <= hi; a++) if (dark(u, a)) return true;
    return false;
  };
  const scan = (dir: number) => {
    const edge = dir > 0 ? hi : lo;
    // Per position along the axis: the stroke's length from the line (0: none, -1: runs on too long).
    const lens: number[] = [];
    for (let u = a0; u <= a1; u++) {
      // (the line's anti-aliased edge may be too pale to count as stroke)
      const k = dark(u, edge + dir) ? 1 : dark(u, edge + 2 * dir) ? 2 : 0;
      let n = 0;
      if (k) while (n <= maxLen && dark(u, edge + dir * (k + n))) n++;
      lens.push(!k ? 0 : n > maxLen ? -1 : n + k - 1);
    }
    // Darkness-weighted middle along the axis of the columns i - 1..j + 1 over the distances k0..k1.
    const middle = (i: number, j: number, k0: number, k1: number) => {
      let sw = 0;
      let su = 0;
      for (let v = i - 1; v <= j + 1; v++)
        for (let k = k0; k <= k1; k++) {
          const wgt = darkness(a0 + v, edge + dir * k);
          sw += wgt;
          su += wgt * (a0 + v);
        }
      return sw ? su / sw : (i + j) / 2 + a0;
    };
    const marks: { pos: number; length: number }[] = [];
    for (let i = 0; i < lens.length; i++) {
      if (lens[i] === 0 || (lens[i] > 0 && lens[i] < 2)) continue;
      let j = i;
      while (j + 1 < lens.length && (lens[j + 1] >= 2 || lens[j + 1] === -1)) j++;
      // Marks that touch (a log axis' major and the minor next to it, real bar-20) part where the length steps
      // by 30% and stays: a mark's anti-aliased ends taper a pixel at a time.
      for (let k = i; k + 2 <= j; k++) {
        const [p, q, r] = [lens[k], lens[k + 1], lens[k + 2]];
        if (p >= 2 && q >= 2 && r >= 2 && Math.max(p, q) / Math.min(p, q) >= 1.3 && Math.abs(q - r) <= 1) {
          j = k;
          break;
        }
      }
      const run = lens.slice(i, j + 1);
      const length = Math.max(...run);
      // A tick mark leaves the line on at least one side of it (the // marks of a break stand in a gap of
      // the line) and runs straight out from it (a slash drifts along the axis by its length).
      const beside = (from: number, to: number) => {
        for (let v = from; v <= to; v++) if (!onLine(a0 + v)) return false;
        return true;
      };
      const straight = Math.abs(middle(i, j, length, length) - middle(i, j, 1, 1)) <= 1;
      if (!run.includes(-1) && j - i + 1 <= maxW && (beside(i - 3, i - 1) || beside(j + 1, j + 3)) && straight)
        // From its outer half: next to the axis a crossing line (the other axis, a gridline at a corner) runs on
        // past it and pulls the middle its way (real bar-2: 1.5–2 px at both end ticks).
        marks.push({ pos: middle(i, j, length >= 4 ? Math.ceil(length / 2) : 1, length), length });
      i = j;
    }
    return marks;
  };
  const out = scan(outward(line.side));
  const inn = scan(-outward(line.side));
  const isOut = out.length >= inn.length;
  const found = isOut ? out : inn;
  // Major and minor by length: split at the largest jump between sorted lengths, when there is a clear one.
  const lengths = found.map((m) => m.length).sort((a, b) => a - b);
  let split = Number.NEGATIVE_INFINITY;
  let jump = 1;
  for (let i = 0; i + 1 < lengths.length; i++)
    if (lengths[i + 1] / lengths[i] > jump)
      [jump, split] = [lengths[i + 1] / lengths[i], (lengths[i] + lengths[i + 1]) / 2];
  if (jump < 1.3) split = Number.NEGATIVE_INFINITY;
  const marks = found.map((m) => ({ pos: m.pos, major: m.length > split }));
  const keep = new Set<AxisTickMark>();
  for (const major of [true, false]) {
    const cls = marks.filter((m) => m.major === major);
    if (cls.length < 3) {
      for (const m of cls) keep.add(m);
      continue;
    }
    const nn = cls.map((m, i) =>
      Math.min(
        i > 0 ? m.pos - cls[i - 1].pos : Number.POSITIVE_INFINITY,
        i + 1 < cls.length ? cls[i + 1].pos - m.pos : Number.POSITIVE_INFINITY,
      ),
    );
    const sorted = [...nn].sort((a, b) => a - b);
    const typical = sorted[Math.floor((sorted.length - 1) / 2)];
    cls.forEach((m, i) => nn[i] >= CROWDED * typical && keep.add(m));
  }
  return { marks: marks.filter((m) => keep.has(m)), outward: isOut };
}

/** A tick placed at `pos` snapped to the nearest major mark within `tol`, else the nearest mark, else `pos`. */
export function snapAxisTick(marks: AxisTickMark[], pos: number, tol: number): number {
  const nearest = (ms: AxisTickMark[]) =>
    ms.reduce<AxisTickMark | null>(
      (best, m) =>
        Math.abs(m.pos - pos) <= tol && (!best || Math.abs(m.pos - pos) < Math.abs(best.pos - pos)) ? m : best,
      null,
    );
  return (nearest(marks.filter((m) => m.major)) ?? nearest(marks))?.pos ?? pos;
}

// Shortest straight run of stroke that counts as an axis line near a click, px.
const MIN_LINE = 24;

/**
 * The axis lines near `p` (pixel indices): for each direction, the line of stroke within `reach` of p across
 * it that passes within `reach` of p along it, the longest such run if it is at least 24 px long.
 */
function linesNear(img: PixelImage, p: Point, reach: number): AxisLine[] {
  const x0 = clamp(Math.round(p.x - 4 * reach), 0, img.width - 1);
  const y0 = clamp(Math.round(p.y - 4 * reach), 0, img.height - 1);
  const S = strokes(
    img,
    background(
      img,
      x0,
      y0,
      clamp(Math.round(p.x + 4 * reach), x0 + 1, img.width),
      clamp(Math.round(p.y + 4 * reach), y0 + 1, img.height),
    ),
  );
  const out: AxisLine[] = [];
  for (const horizontal of [true, false]) {
    const dark = framed(horizontal, (x, y) => (S.dark(x, y) ? 1 : 0));
    const [u, c] = horizontal ? [Math.round(p.x), Math.round(p.y)] : [Math.round(p.y), Math.round(p.x)];
    const end = horizontal ? img.width : img.height;
    let best: { at: number; from: number; to: number } | null = null;
    for (let a = c - reach; a <= c + reach; a++) {
      let start = -1;
      for (let k = 0; k <= reach && start < 0; k++) start = dark(u + k, a) ? u + k : dark(u - k, a) ? u - k : -1;
      if (start < 0) continue;
      let lo = start;
      let hi = start;
      while (lo > 0 && dark(lo - 1, a)) lo--;
      while (hi < end - 1 && dark(hi + 1, a)) hi++;
      if (hi - lo + 1 >= MIN_LINE && (!best || hi - lo > best.to - best.from)) best = { at: a, from: lo, to: hi };
    }
    // The side only says which way is "outward"; findAxisTickMarks reads both.
    if (best) out.push({ side: horizontal ? 'bottom' : 'left', ...best });
  }
  return out;
}

/**
 * A clicked calibration point moved onto the nearest tick mark of an axis line near it: for each axis line
 * within `reach` px (one per direction), the nearest mark along it within `tol` (major marks first), and of
 * those the one nearest the click. The point lands where the mark meets the line. Points are page coordinates
 * (pixel i covers [i, i + 1)); null when there is no line or no mark near enough.
 */
export function snapToAxisTick(img: PixelImage, p: Point, reach: number, tol: number): Point | null {
  // axis-lines works in pixel indices: a pixel's middle is its index.
  const q = { x: p.x - 0.5, y: p.y - 0.5 };
  let best: { at: Point; d: number } | null = null;
  for (const line of linesNear(img, q, Math.max(2, Math.round(reach)))) {
    const horizontal = isHorizontal(line.side);
    const pos = horizontal ? q.x : q.y;
    const marks = findAxisTickMarks(img, line).marks;
    if (!marks.some((m) => Math.abs(m.pos - pos) <= tol)) continue;
    const to = snapAxisTick(marks, pos, tol);
    // The middle of the line's rows: line.at is the first of them, 1–2 px off for a click at the origin.
    const { lo, hi } = lineExtent(img, line, 6);
    const mid = (lo + hi) / 2;
    const at = horizontal ? { x: to + 0.5, y: mid + 0.5 } : { x: mid + 0.5, y: to + 0.5 };
    const d = Math.hypot(at.x - p.x, at.y - p.y);
    if (!best || d < best.d) best = { at, d };
  }
  return best?.at ?? null;
}
