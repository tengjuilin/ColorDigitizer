// Polar tool, edits: every change the Polar tool makes to panel.polar, as functions on PolarSettings, so the
// tool's clicks, the cards and the agent API (agent/api.ts) make the same change the same way. Each one mutates
// the settings it is given; callers run it inside ws.commit. Functions that take an image read pixels (circle
// fits, slice colors, Detect slices); the rest are pure.

import { median } from 'colormeris';
import { normAngle } from '@/core/imaging/polar/angles.ts';
import { circleFromEdge, refineCircle, sampleRgb } from '@/core/imaging/polar/circle.ts';
import { detectWedges } from '@/core/imaging/polar/wedges.ts';
import { newChartId } from '@/core/project/chart-project.ts';
import { PALETTE } from '@/shared/constants/charts.ts';
import type { PixelImage, Point, PolarSettings, Rgb, Series } from '@/shared/types/index.ts';
import { nextName } from '@/shared/utils/edit-math.ts';
import { addBoundary, moveBoundary, removeBoundary, slicesFromWedges, trustedFit } from './polar-model.ts';

const at = (c: Point, a: number, r: number): Point => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
export const angleOf = (c: Point, p: Point) => Math.atan2(p.y - c.y, p.x - c.x);

/** A slice's color: the per-channel median along its middle angle across the ring (text inside it is ignored). */
export function sliceColorFor(img: PixelImage | null, polar: PolarSettings) {
  return (a0: number, a1: number): Rgb => {
    const c = polar.center;
    const ring = polar.rings[0];
    if (!img || !c || !ring) return [128, 128, 128];
    const a = a0 + (a1 - a0) / 2;
    const samples = [0.3, 0.42, 0.54, 0.66, 0.78].map((f) => {
      const q = at(c, a, ring.r0 + f * (ring.r1 - ring.r0));
      return sampleRgb(img, q.x, q.y);
    });
    return [0, 1, 2].map((ch) => Math.round(median(samples.map((s) => s[ch])))) as Rgb;
  };
}

/** A circle for the center: its middle, radius and hole, and how it was found. */
export interface CircleFit {
  center: Point;
  r: number;
  rIn: number;
  how: 'snapped' | 'edge' | 'clicks';
}

/**
 * Where the center click (and an optional edge click) puts a pie's circle. Without an edge: a clean fit near
 * the click (refineCircle + trustedFit), else null (the caller asks for the edge). With an edge: the circle
 * through it (circleFromEdge), else the two clicks themselves. `exact` places it as clicked (Alt).
 */
export function fitPieCircle(
  img: PixelImage | null,
  click: Point,
  opts: { edge?: Point; exact?: boolean } = {},
): CircleFit | null {
  const { edge, exact } = opts;
  if (edge) {
    const r = Math.hypot(edge.x - click.x, edge.y - click.y);
    const fit = !exact && img && r > 0 ? circleFromEdge(img, click, edge) : null;
    if (fit) return { center: fit.center, r: fit.r, rIn: fit.rIn, how: 'edge' };
    return { center: click, r, rIn: 0, how: 'clicks' };
  }
  if (exact || !img) return null;
  const fit = refineCircle(img, { center: click });
  return fit && trustedFit(click, fit) ? { center: fit.center, r: fit.r, rIn: fit.rIn, how: 'snapped' } : null;
}

/** Sets the center and outer circle; a pie's ring follows (made on first use). */
export function setCircle(polar: PolarSettings, center: Point, r: number, rIn: number): void {
  polar.center = { x: center.x, y: center.y };
  polar.radius = r;
  if (polar.kind !== 'pie' || !(r > 0)) return;
  const ring = polar.rings[0];
  if (ring) Object.assign(ring, { r0: rIn, r1: r });
  else polar.rings = [{ id: newChartId('g'), r0: rIn, r1: r, total: null }];
}

/** Detect slices: replaces every slice with the detected ones; returns how many (0: nothing changed). */
export function detectSlices(img: PixelImage, polar: PolarSettings): number {
  const ring = polar.rings[0];
  if (!polar.center || !ring) return 0;
  const wedges = detectWedges(img, polar.center, ring);
  if (!wedges.length) return 0;
  polar.slices = slicesFromWedges(wedges, ring.id, () => newChartId('e'));
  return wedges.length;
}

/** Splits the slice at page angle `a`; returns whether a boundary was added. */
export function addSliceBoundary(img: PixelImage | null, polar: PolarSettings, a: number): boolean {
  const ring = polar.rings[0];
  if (!ring) return false;
  const before = polar.slices.length;
  polar.slices = addBoundary(polar.slices, ring.id, a, sliceColorFor(img, polar), () => newChartId('e'));
  return polar.slices.length > before || before === 0;
}

/** Merges the two slices at the boundary at page angle `a`. */
export function removeSliceBoundary(img: PixelImage | null, polar: PolarSettings, a: number): void {
  polar.slices = removeBoundary(polar.slices, normAngle(a), sliceColorFor(img, polar));
}

export function moveSliceBoundary(img: PixelImage | null, polar: PolarSettings, from: number, to: number): void {
  polar.slices = moveBoundary(polar.slices, from, to, sliceColorFor(img, polar));
}

/** Names slices in result order (from 12 o'clock clockwise, orderedSlices); `printed` are their printed %. */
export function nameSlices(
  polar: PolarSettings,
  ordered: readonly string[],
  names: readonly (string | null)[],
  printed?: readonly (number | null)[],
): void {
  ordered.forEach((id, i) => {
    const s = polar.slices.find((x) => x.id === id);
    if (!s) return;
    if (names[i] != null) s.name = names[i] as string;
    if (printed && printed[i] !== undefined) s.printed = printed[i];
  });
}

export function setRingTotal(polar: PolarSettings, total: number | null): void {
  const ring = polar.rings[0];
  if (ring) ring.total = total;
}

/**
 * Adds a radius ('radial') or angle tick; `restart` (the first click of a mode) empties a list that has two.
 * Returns the tick's id.
 */
export function addPolarTick(
  polar: PolarSettings,
  which: 'radial' | 'angle',
  p: Point,
  opts: { value?: number; restart?: boolean } = {},
): string {
  const list = which === 'radial' ? polar.radial.ticks : polar.angleTicks;
  if (opts.restart && list.length >= 2) list.length = 0;
  const id = newChartId(which === 'radial' ? 'k' : 'a');
  list.push({ id, x: p.x, y: p.y, value: opts.value ?? Number.NaN });
  return id;
}

/** Replaces a tick list with these page points and values. */
export function setPolarTicks(
  polar: PolarSettings,
  which: 'radial' | 'angle',
  ticks: { at: Point; value: number }[],
): void {
  const list = ticks.map((t) => ({
    id: newChartId(which === 'radial' ? 'k' : 'a'),
    x: t.at.x,
    y: t.at.y,
    value: t.value,
  }));
  if (which === 'radial') polar.radial.ticks = list;
  else polar.angleTicks = list;
}

const hexRgb = (h: string) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16)) as Rgb;

/** Adds a series ("Series n", colored from the palette by its place unless given) and returns it. */
export function addPolarSeries(polar: PolarSettings, opts: { name?: string; rgb?: Rgb | null } = {}): Series {
  const list = polar.series;
  const s: Series = {
    id: newChartId('s'),
    name:
      opts.name ||
      nextName(
        'Series',
        list.map((x) => x.name),
      ),
    rgb: opts.rgb ?? hexRgb(PALETTE[list.length % PALETTE.length]),
    marker: null,
    hollow: false,
    line: null,
    ignored: [],
  };
  list.push(s);
  return s;
}

export function removePolarSeries(polar: PolarSettings, id: string): void {
  polar.series = polar.series.filter((s) => s.id !== id);
  polar.points = polar.points.filter((q) => q.seriesId !== id);
}

/** Adds a point to a series; returns its id. */
export function addPolarPoint(polar: PolarSettings, seriesId: string, p: Point): string {
  const id = newChartId('e');
  polar.points.push({
    id,
    seriesId,
    x: p.x,
    y: p.y,
    categoryId: null,
    err: { x: { lo: null, hi: null }, y: { lo: null, hi: null } },
    src: 'user',
  });
  return id;
}

export function removePolarPoints(polar: PolarSettings, ids: readonly string[]): number {
  const n = polar.points.length;
  const drop = new Set(ids);
  polar.points = polar.points.filter((q) => !drop.has(q.id));
  return n - polar.points.length;
}
