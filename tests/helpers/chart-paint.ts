// Anti-aliased chart painting into a PixelImage, for fast unit tests of the chart detectors (no text; the
// fixtures with real text come from scripts/make-charts.mjs). Coordinates are page pixels: pixel (x, y)
// covers [x, x + 1) × [y, y + 1), so its center is (x + 0.5, y + 0.5). Each call rasterizes its shape at
// 4 × 4 subsamples per pixel into a coverage mask and blends the color over the image with the covered
// fraction as alpha, as a canvas with anti-aliasing does: edges get the in-between colors of real figures.

import type { Box, PixelImage, Point, Rgb } from '@/shared/types/index.ts';

const SS = 4;
const BLACK: Rgb = [0, 0, 0];

export type PaintShape = 'circle' | 'square' | 'diamond' | 'triangle-up' | 'triangle-down' | 'cross' | 'plus';
export type AxisSide = 'bottom' | 'top' | 'left' | 'right';

/** Subsample coverage over a pixel box of the image (clipped to it). */
interface Mask {
  x0: number;
  y0: number;
  w: number;
  h: number;
  bits: Uint8Array;
}

function makeMask(img: PixelImage, b: Box): Mask {
  const x0 = Math.max(0, Math.floor(b.x0));
  const y0 = Math.max(0, Math.floor(b.y0));
  const w = Math.max(0, Math.min(img.width, Math.ceil(b.x1)) - x0);
  const h = Math.max(0, Math.min(img.height, Math.ceil(b.y1)) - y0);
  return { x0, y0, w, h, bits: new Uint8Array(w * SS * h * SS) };
}

// Marks the subsamples inside `b` whose centers pass `inside` (a union with what is already marked).
function cover(m: Mask, b: Box, inside: (x: number, y: number) => boolean) {
  const W = m.w * SS;
  const sx0 = Math.max(0, Math.floor((b.x0 - m.x0) * SS));
  const sx1 = Math.min(W, Math.ceil((b.x1 - m.x0) * SS));
  const sy0 = Math.max(0, Math.floor((b.y0 - m.y0) * SS));
  const sy1 = Math.min(m.h * SS, Math.ceil((b.y1 - m.y0) * SS));
  for (let sy = sy0; sy < sy1; sy++) {
    const y = m.y0 + (sy + 0.5) / SS;
    for (let sx = sx0; sx < sx1; sx++)
      if (!m.bits[sy * W + sx] && inside(m.x0 + (sx + 0.5) / SS, y)) m.bits[sy * W + sx] = 1;
  }
}

// Blends `rgb` over the image with each pixel's covered fraction as alpha.
function blend(img: PixelImage, m: Mask, rgb: Rgb) {
  const W = m.w * SS;
  for (let py = 0; py < m.h; py++)
    for (let px = 0; px < m.w; px++) {
      let n = 0;
      for (let j = 0; j < SS; j++) for (let k = 0; k < SS; k++) n += m.bits[(py * SS + j) * W + px * SS + k];
      if (!n) continue;
      const a = n / (SS * SS);
      const i = ((m.y0 + py) * img.width + m.x0 + px) * 4;
      for (let c = 0; c < 3; c++) img.data[i + c] = Math.round(img.data[i + c] * (1 - a) + rgb[c] * a);
      img.data[i + 3] = 255;
    }
}

// Paints the union of `parts` (each a bounding box and an inside test) in one color.
function paint(img: PixelImage, rgb: Rgb, parts: [Box, (x: number, y: number) => boolean][]) {
  if (!parts.length) return;
  const all = {
    x0: Math.min(...parts.map(([b]) => b.x0)),
    y0: Math.min(...parts.map(([b]) => b.y0)),
    x1: Math.max(...parts.map(([b]) => b.x1)),
    y1: Math.max(...parts.map(([b]) => b.y1)),
  };
  const m = makeMask(img, all);
  for (const [b, inside] of parts) cover(m, b, inside);
  blend(img, m, rgb);
}

const rectPart = (b: Box): [Box, (x: number, y: number) => boolean] => [
  b,
  (x, y) => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1,
];

const box = (x0: number, y0: number, x1: number, y1: number): Box => ({
  x0: Math.min(x0, x1),
  y0: Math.min(y0, y1),
  x1: Math.max(x0, x1),
  y1: Math.max(y0, y1),
});

// A straight segment with butt ends, `width` thick.
function segmentPart(a: Point, b: Point, width: number): [Box, (x: number, y: number) => boolean] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1e-9;
  const ux = dx / len;
  const uy = dy / len;
  const h = width / 2;
  return [
    box(Math.min(a.x, b.x) - h, Math.min(a.y, b.y) - h, Math.max(a.x, b.x) + h, Math.max(a.y, b.y) + h),
    (x, y) => {
      const t = (x - a.x) * ux + (y - a.y) * uy;
      return t >= 0 && t <= len && Math.abs(-(x - a.x) * uy + (y - a.y) * ux) <= h;
    },
  ];
}

const discPart = (c: Point, r: number): [Box, (x: number, y: number) => boolean] => [
  box(c.x - r, c.y - r, c.x + r, c.y + r),
  (x, y) => (x - c.x) ** 2 + (y - c.y) ** 2 <= r * r,
];

function insidePolygon(pts: Point[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function segmentDistance(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

const polygonBox = (pts: Point[], pad: number) =>
  box(
    Math.min(...pts.map((p) => p.x)) - pad,
    Math.min(...pts.map((p) => p.y)) - pad,
    Math.max(...pts.map((p) => p.x)) + pad,
    Math.max(...pts.map((p) => p.y)) + pad,
  );

/** Fills a box (page pixels; fractional edges give partly covered pixels). */
export function fillRect(img: PixelImage, b: Box, rgb: Rgb) {
  paint(img, rgb, [rectPart(box(b.x0, b.y0, b.x1, b.y1))]);
}

/** Outlines a box with a stroke `width` thick centered on its edges, as a canvas strokeRect does. */
export function strokeRect(img: PixelImage, b: Box, width: number, rgb: Rgb) {
  const h = width / 2;
  const outer = box(b.x0 - h, b.y0 - h, b.x1 + h, b.y1 + h);
  const inner = box(b.x0 + h, b.y0 + h, b.x1 - h, b.y1 - h);
  paint(img, rgb, [
    [outer, (x, y) => !(x >= inner.x0 && x < inner.x1 && y >= inner.y0 && y < inner.y1) && rectPart(outer)[1](x, y)],
  ]);
}

/**
 * The outline of a marker shape `size` px across, centered on `c`: circle (radius size / 2), square
 * (side size), diamond (vertices size / 2 from c), triangles (vertices on the circle of radius size / 2, so
 * their centroid is c, as in matplotlib). Cross and plus are two strokes, see `markerStrokes`.
 */
export function markerPolygon(c: Point, size: number, shape: PaintShape): Point[] {
  const r = size / 2;
  const at = (deg: number[]) => deg.map((d) => ({ x: c.x + r * Math.cos(d), y: c.y + r * Math.sin(d) }));
  const rad = Math.PI / 180;
  switch (shape) {
    case 'square':
      return [
        { x: c.x - r, y: c.y - r },
        { x: c.x + r, y: c.y - r },
        { x: c.x + r, y: c.y + r },
        { x: c.x - r, y: c.y + r },
      ];
    case 'diamond':
      return at([-90, 0, 90, 180].map((d) => d * rad));
    case 'triangle-up':
      return at([-90, 30, 150].map((d) => d * rad));
    case 'triangle-down':
      return at([90, 210, 330].map((d) => d * rad));
    default:
      return at(Array.from({ length: 64 }, (_, i) => (i * 2 * Math.PI) / 64));
  }
}

/** The two strokes of a cross (diagonals of the size × size box) or plus marker. */
export function markerStrokes(c: Point, size: number, shape: 'cross' | 'plus'): [Point, Point][] {
  const r = size / 2;
  return shape === 'plus'
    ? [
        [
          { x: c.x - r, y: c.y },
          { x: c.x + r, y: c.y },
        ],
        [
          { x: c.x, y: c.y - r },
          { x: c.x, y: c.y + r },
        ],
      ]
    : [
        [
          { x: c.x - r, y: c.y - r },
          { x: c.x + r, y: c.y + r },
        ],
        [
          { x: c.x - r, y: c.y + r },
          { x: c.x + r, y: c.y - r },
        ],
      ];
}

/**
 * Draws a marker. Filled shapes are filled (no edge); `hollow` ones are only outlined, with a stroke
 * `lineWidth` thick centered on the outline. Cross and plus are always strokes `lineWidth` thick.
 */
export function drawMarker(
  img: PixelImage,
  c: Point,
  size: number,
  shape: PaintShape,
  rgb: Rgb,
  { hollow = false, lineWidth = 1 }: { hollow?: boolean; lineWidth?: number } = {},
) {
  if (shape === 'cross' || shape === 'plus') {
    paint(
      img,
      rgb,
      markerStrokes(c, size, shape).map(([a, b]) => segmentPart(a, b, lineWidth)),
    );
    return;
  }
  const h = lineWidth / 2;
  if (shape === 'circle') {
    const r = size / 2;
    paint(img, rgb, [
      [
        box(c.x - r - h, c.y - r - h, c.x + r + h, c.y + r + h),
        (x, y) => {
          const d = Math.hypot(x - c.x, y - c.y);
          return hollow ? Math.abs(d - r) <= h : d <= r;
        },
      ],
    ]);
    return;
  }
  const pts = markerPolygon(c, size, shape);
  const near = (x: number, y: number) =>
    pts.some((p, i) => segmentDistance({ x, y }, p, pts[(i + 1) % pts.length]) <= h);
  paint(img, rgb, [[polygonBox(pts, hollow ? h : 0), hollow ? near : (x, y) => insidePolygon(pts, x, y)]]);
}

/**
 * Strokes a polyline `width` thick with butt ends and round joins. `dash` alternates on and off lengths
 * (px along the arc length, as canvas setLineDash), carried across vertices.
 */
export function strokePolyline(
  img: PixelImage,
  pts: Point[],
  width: number,
  rgb: Rgb,
  { dash }: { dash?: number[] } = {},
) {
  const parts: [Box, (x: number, y: number) => boolean][] = [];
  const pattern = dash?.length ? (dash.length % 2 ? [...dash, ...dash] : dash) : null;
  let k = 0; // index into the pattern
  let left = pattern ? pattern[0] : Number.POSITIVE_INFINITY; // length left in the current dash or gap
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!len) continue;
    const at = (s: number) => ({ x: a.x + ((b.x - a.x) * s) / len, y: a.y + ((b.y - a.y) * s) / len });
    let s = 0;
    while (s < len) {
      const step = Math.min(left, len - s);
      if (k % 2 === 0) {
        parts.push(segmentPart(at(s), at(s + step), width));
        // A round join where an "on" piece continues past this vertex.
        if (s + step >= len && left > step && i + 2 < pts.length) parts.push(discPart(b, width / 2));
      }
      s += step;
      left -= step;
      if (left <= 1e-9 && pattern) {
        k = (k + 1) % pattern.length;
        left = pattern[k];
      }
    }
  }
  paint(img, rgb, parts);
}

const TAU = 2 * Math.PI;

/**
 * Fills the annular wedge r0 ≤ r ≤ r1 from page angle a0 to a1 (radians, atan2 of page dx, dy: 0 points
 * right, π / 2 down, so angles grow clockwise on screen). a1 − a0 ≥ 2π fills the whole ring.
 */
export function fillWedge(img: PixelImage, c: Point, r0: number, r1: number, a0: number, a1: number, rgb: Rgb) {
  const span = a1 - a0;
  paint(img, rgb, [
    [
      box(c.x - r1, c.y - r1, c.x + r1, c.y + r1),
      (x, y) => {
        const d = Math.hypot(x - c.x, y - c.y);
        if (d < r0 || d > r1) return false;
        if (span >= TAU) return true;
        const t = (((Math.atan2(y - c.y, x - c.x) - a0) % TAU) + TAU) % TAU;
        return t <= span;
      },
    ],
  ]);
}

export interface AxisSpec {
  side: AxisSide;
  /** Start and end of the axis line along it (page x for bottom/top, page y for left/right). */
  from: number;
  to: number;
  /** The line's center across it (page y for bottom/top, page x for left/right). */
  at: number;
  /** Major tick positions along the axis. */
  ticks: number[];
  tickLen: number;
  /** Ticks point into the plot instead of away from it. */
  inward?: boolean;
  /** Minor tick positions (half as long). */
  minor?: number[];
  /** Line and tick width, px (default 1). */
  width?: number;
  rgb?: Rgb;
}

/** An axis line with square ends (so it meets the other axis) and tick marks. */
export function drawAxis(img: PixelImage, spec: AxisSpec) {
  const { side, from, to, at, ticks, tickLen, inward = false, minor = [], width = 1, rgb = BLACK } = spec;
  const h = width / 2;
  const horizontal = side === 'bottom' || side === 'top';
  const dir = (side === 'bottom' || side === 'right' ? 1 : -1) * (inward ? -1 : 1);
  const lo = Math.min(from, to) - h;
  const hi = Math.max(from, to) + h;
  const across = (a: number, b: number, p0: number, p1: number) => (horizontal ? box(a, p0, b, p1) : box(p0, a, p1, b));
  const parts = [rectPart(across(lo, hi, at - h, at + h))];
  const tick = (p: number, len: number) => parts.push(rectPart(across(p - h, p + h, at, at + dir * (h + len))));
  for (const p of ticks) tick(p, tickLen);
  for (const p of minor) tick(p, tickLen / 2);
  paint(img, rgb, parts);
}

/**
 * An error bar from `lo` to `hi` (page y, or page x when `horizontal`) through c.x (or c.y), `width`
 * thick, with caps `cap` px long at both ends (0: none).
 */
export function drawErrorBar(
  img: PixelImage,
  c: Point,
  lo: number,
  hi: number,
  {
    cap = 0,
    width = 1,
    rgb = BLACK,
    horizontal = false,
  }: { cap?: number; width?: number; rgb?: Rgb; horizontal?: boolean } = {},
) {
  const h = width / 2;
  const at = horizontal ? c.y : c.x;
  const along = (a: number, b: number, p0: number, p1: number) => (horizontal ? box(a, p0, b, p1) : box(p0, a, p1, b));
  const parts = [rectPart(along(Math.min(lo, hi), Math.max(lo, hi), at - h, at + h))];
  if (cap > 0) for (const end of [lo, hi]) parts.push(rectPart(along(end - h, end + h, at - cap / 2, at + cap / 2)));
  paint(img, rgb, parts);
}
