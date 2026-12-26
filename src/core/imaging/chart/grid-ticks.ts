// Tick positions for an axis without tick marks (pure): spreadsheet-style charts draw light gridlines at the
// labelled values and often no axis line at all; other charts print labels beside a bare axis line. Both give
// the positions findAxisTickLabels needs as "marks" on a virtual axis line at the plot area's edge.
//
//   findGridlines(img, area, across) → {pos, from, to}[]   thin light lines spanning the plot area
//   labelRows(img, line) → number[]                          middles of the label text beside an axis line
//   virtualAxis(area, side) → FoundAxisLine                   the plot area's edge as an axis line
//
// Chart coordinates: pixel i covers [i, i + 1).

import type { AxisSide, Box, PixelImage } from '@/shared/types/index.ts';
import type { FoundAxisLine } from './axis-find.ts';

const px = (img: PixelImage, x: number, y: number): [number, number, number] | null => {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return null;
  const i = (y * img.width + x) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
};
const diff = (a: number[], b: number[]) =>
  Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
const sat = (c: number[]) => Math.max(...c) - Math.min(...c);
const mean = (c: number[]) => (c[0] + c[1] + c[2]) / 3;

/** The most common color in the box's border: the page. */
function pageColor(img: PixelImage, b: Box): number[] {
  const counts = new Map<number, number>();
  const add = (x: number, y: number) => {
    const c = px(img, Math.round(x), Math.round(y));
    if (!c) return;
    const k = ((c[0] >> 3) << 10) | ((c[1] >> 3) << 5) | (c[2] >> 3);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  };
  for (let x = b.x0; x <= b.x1; x += 2) [add(x, b.y0 - 3), add(x, b.y1 + 3)];
  for (let y = b.y0; y <= b.y1; y += 2) [add(b.x0 - 3, y), add(b.x1 + 3, y)];
  let best = 0x7fff;
  let n = -1;
  for (const [k, v] of counts) if (v > n) [best, n] = [k, v];
  return [((best >> 10) & 31) * 8 + 4, ((best >> 5) & 31) * 8 + 4, (best & 31) * 8 + 4];
}

export interface Gridline {
  /** The line's middle across (y for horizontal lines, x for vertical ones). */
  pos: number;
  /** Its extent along. */
  from: number;
  to: number;
}

/**
 * Thin, gray, page-like-on-both-sides lines across the plot area: horizontal ones (`across` 'y', for a value
 * axis on the left or right) or vertical ones ('x'). A line counts where it shows on at least half the area's
 * width; bars drawn over it hide the rest. The plot area's own frame and axis lines are included.
 */
export function findGridlines(img: PixelImage, area: Box, across: 'x' | 'y'): Gridline[] {
  const page = pageColor(img, area);
  const vert = across === 'x';
  // u along the line, v across it.
  const [u0, u1, v0, v1] = vert ? [area.y0, area.y1, area.x0, area.x1] : [area.x0, area.x1, area.y0, area.y1];
  const len = u1 - u0;
  const pad = Math.max(4, 0.04 * (v1 - v0));
  const at = (u: number, v: number) => (vert ? px(img, v, u) : px(img, u, v));
  const ua = Math.ceil(u0 + 0.02 * len);
  const ub = Math.floor(u1 - 0.02 * len);
  const step = Math.max(1, Math.floor((ub - ua) / 300));
  // A pixel is on a thin line: off the page, gray, and the page 3 px to both sides across.
  const onLine = (u: number, v: number) => {
    const c = at(u, v);
    if (!c || diff(c, page) < 10 || sat(c) > 40) return 0;
    // Page on both sides; a baseline under bars has page on one side only, where no bar stands.
    for (const d of [3, 4]) {
      const a = at(u, v - d);
      const b = at(u, v + d);
      if (!a || !b || diff(a, page) > 8 || diff(b, page) > 8) return 0;
    }
    return 1;
  };
  // Cover among the columns where a line could show: bars drawn over it (not page 4 px to either side) hide
  // it, and a row through many bars still counts when it shows everywhere between them.
  const pageAt = (u: number, v: number) => {
    const c = at(u, v);
    return !!c && diff(c, page) <= 8;
  };
  const cover: number[] = [];
  const vs: number[] = [];
  for (let v = Math.floor(v0 - pad); v <= Math.ceil(v1 + pad); v++) {
    let n = 0;
    let m = 0;
    let all = 0;
    for (let u = ua; u <= ub; u += step, all++) {
      if (!pageAt(u, v - 4) || !pageAt(u, v + 4)) continue;
      m++;
      n += onLine(u, v);
    }
    cover.push(m >= Math.max(6, 0.08 * all) ? n / m : 0);
    vs.push(v);
  }
  const lines: Gridline[] = [];
  for (let i = 0; i < cover.length; i++) {
    if (cover[i] < 0.7) continue;
    // A run of covered rows is one line (anti-aliased over 2–3 rows).
    let j = i;
    while (j + 1 < cover.length && cover[j + 1] >= 0.2) j++;
    // Its middle: darkness-weighted rows, over the columns that are on it.
    let sw = 0;
    let s = 0;
    for (let u = ua; u <= ub; u += step) {
      if (!onLine(u, vs[i]) && !onLine(u, vs[j])) continue;
      // (the rows beside the run, where they were scanned: a line at the edge has none on one side)
      for (let k = Math.max(0, i - 1); k <= Math.min(vs.length - 1, j + 1); k++) {
        const c = at(u, vs[k]);
        if (!c) continue;
        const w = Math.max(0, mean(page) - mean(c));
        sw += w;
        s += w * (vs[k] + 0.5);
      }
    }
    if (sw > 0 && j - i <= 4) {
      const pos = s / sw;
      // Its extent along: where it stops showing, from the middle outward.
      const row = Math.floor(pos);
      const on = (u: number) => onLine(u, row) || onLine(u, row - 1) || onLine(u, row + 1);
      const onRow = (u: number, r: number) => pageAt(u, r) && pageAt(u, r - 1) && pageAt(u, r + 1);
      // Bars drawn over it hide it for as long as they are wide; a stretch of bare page longer than a dash gap
      // ends it (real bar-4: the walk went on across 28 px of page into the tick labels).
      const bare = (u: number) => onRow(u, row);
      const pageGap = Math.max(12, 0.02 * len);
      let from = Math.round((u0 + u1) / 2);
      let to = from;
      for (let u = from, gap = 0, pg = 0; u > u0 - 0.1 * len && gap < 0.4 * len && pg < pageGap; u--)
        on(u) ? ([from, gap, pg] = [u, 0, 0]) : (gap++, bare(u) && pg++);
      for (let u = to, gap = 0, pg = 0; u < u1 + 0.1 * len && gap < 0.4 * len && pg < pageGap; u++)
        on(u) ? ([to, gap, pg] = [u + 1, 0, 0]) : (gap++, bare(u) && pg++);
      lines.push({ pos, from, to });
    }
    i = j;
  }
  return lines;
}

/** The plot area's edge on `side` as an axis line of no width. */
export function virtualAxis(area: Box, side: AxisSide): FoundAxisLine {
  const horizontal = side === 'bottom' || side === 'top';
  const at = side === 'left' ? area.x0 : side === 'right' ? area.x1 : side === 'top' ? area.y0 : area.y1;
  return horizontal
    ? { side, at, from: area.x0, to: area.x1, width: 0 }
    : { side, at, from: area.y0, to: area.y1, width: 0 };
}

/**
 * Label middles beside an axis line without tick marks: the ink outside the line (within 140 px) projected
 * onto the line, split where the projection is empty. Positions are text middles, a little less exact than
 * marks.
 */
export function labelRows(img: PixelImage, line: FoundAxisLine): number[] {
  const horizontal = line.side === 'bottom' || line.side === 'top';
  const out = line.side === 'bottom' || line.side === 'right' ? 1 : -1;
  const area: Box = horizontal
    ? { x0: line.from, x1: line.to, y0: line.at - 10, y1: line.at + 10 }
    : { x0: line.at - 10, x1: line.at + 10, y0: line.from, y1: line.to };
  const page = pageColor(img, area);
  const start = Math.round(line.at + out * (line.width / 2 + 3));
  const depth = horizontal ? 60 : 140;
  const lo = Math.floor(line.from - 12);
  const hi = Math.ceil(line.to + 12);
  const prof: number[] = [];
  for (let u = lo; u <= hi; u++) {
    let n = 0;
    for (let k = 0; k < depth; k++) {
      const a = start + out * k;
      const c = horizontal ? px(img, u, a) : px(img, a, u);
      if (c && diff(c, page) > 60) n++;
    }
    prof.push(n);
  }
  const rows: number[] = [];
  for (let i = 0; i < prof.length; i++) {
    if (!prof[i]) continue;
    let j = i;
    while (j + 1 < prof.length && prof[j + 1]) j++;
    // The middle of the run's extent (glyph tops and bottoms), not its ink centroid: digits are top-heavy.
    if (j - i >= 3) rows.push((lo + i + lo + j + 1) / 2);
    i = j;
  }
  return rows;
}
