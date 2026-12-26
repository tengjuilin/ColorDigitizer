// Overlays of Plot and Polar panels on the images the agent's LLM gets (runner.ts renderView). "calibration"
// shows what the values are read from: axis points with their values and value marks at round numbers along the
// axis (a misplaced point or a misread value then disagrees with the printed labels), the pie's circles and
// numbered slice boundaries. "reconstruction" shows what was extracted: each point with its value, each slice's
// percent. Fixed colors: the image goes to a model, not to the user's theme.

import { rgbToHex } from 'colormeris';
import { axesOf, axisDir, axisValue, categoriesOf, seriesHex } from '@/modules/plot/plot-model.ts';
import { orderedSlices, polarCoords, sliceMidAngle } from '@/modules/polar/polar-model.ts';
import type { Panel, PlotSettings, Point } from '@/shared/types/index.ts';

type ToView = (p: Point) => Point;

const AXIS = '#e22bd0';
const fmt = (v: number) =>
  Math.abs(v) >= 1e4 || (v !== 0 && Math.abs(v) < 1e-3) ? v.toExponential(2) : `${+v.toPrecision(4)}`;

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color = '#000') {
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#fff';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}
function dot(ctx: CanvasRenderingContext2D, p: Point, r: number, color: string, filled = true) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, 2 * Math.PI);
  if (filled) {
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = filled ? '#fff' : color;
  ctx.stroke();
}

/** Round values from lo to hi, about `n` of them (1, 2, 5 × 10^k steps). */
export function niceValues(lo: number, hi: number, n = 6): number[] {
  if (!(hi > lo)) return [];
  const raw = (hi - lo) / n;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toPrecision(12));
  return out;
}

// Value marks along a Plot axis: short ticks at round values (log axes: decades) through the line between the
// two calibration points, labelled, so they can be compared with the figure's own tick labels.
function axisMarks(ctx: CanvasRenderingContext2D, toView: ToView, plot: PlotSettings, key: 'value' | 'x' | 'y') {
  const axis = plot[key];
  const V = axisValue(plot, key);
  const dir = axisDir(axis);
  if (!V || !dir || axis.points.length < 2) return;
  const [a, b] = axis.points;
  const across = dir === 'x' ? 'y' : 'x';
  const at = (a[across] + b[across]) / 2;
  // Page position of a value along `dir`, by bisection on V (monotone).
  const lo = Math.min(a[dir], b[dir]);
  const hi = Math.max(a[dir], b[dir]);
  const span = hi - lo;
  const from = lo - 0.5 * span;
  const to = hi + 0.5 * span;
  const vFrom = V({ x: from, y: from });
  const vTo = V({ x: to, y: to });
  const values =
    axis.scale === 'log10'
      ? niceValues(Math.log10(Math.min(vFrom, vTo)), Math.log10(Math.max(vFrom, vTo)), 6)
          .filter(Number.isInteger)
          .map((e) => 10 ** e)
      : niceValues(Math.min(vFrom, vTo), Math.max(vFrom, vTo), 8);
  const posOf = (v: number) => {
    let s = from;
    let e = to;
    const up = vTo > vFrom;
    for (let i = 0; i < 50; i++) {
      const m = (s + e) / 2;
      if (V({ x: m, y: m }) < v === up) s = m;
      else e = m;
    }
    return (s + e) / 2;
  };
  ctx.font = 'bold 11px sans-serif';
  ctx.textBaseline = 'middle';
  for (const v of values) {
    const pos = posOf(v);
    const p = toView(dir === 'x' ? { x: pos, y: at } : { x: at, y: pos });
    ctx.strokeStyle = AXIS;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (dir === 'x') {
      ctx.moveTo(p.x, p.y - 8);
      ctx.lineTo(p.x, p.y + 8);
    } else {
      ctx.moveTo(p.x - 8, p.y);
      ctx.lineTo(p.x + 8, p.y);
    }
    ctx.stroke();
    const t = fmt(v);
    if (dir === 'x') label(ctx, t, p.x - ctx.measureText(t).width / 2, p.y - 16, AXIS);
    else label(ctx, t, p.x + 11, p.y, AXIS);
  }
  for (const k of axis.points) {
    const p = toView(k);
    dot(ctx, p, 5, '#f29900');
    label(ctx, fmt(k.value), p.x + 8, p.y + 12, '#a35f00');
  }
}

export function drawPlotPanel(ctx: CanvasRenderingContext2D, toView: ToView, panel: Panel, overlay: string) {
  const plot = panel.plot;
  if (overlay === 'calibration') for (const key of axesOf(plot)) axisMarks(ctx, toView, plot, key);
  ctx.font = 'bold 11px sans-serif';
  ctx.textBaseline = 'middle';
  const V = plot.kind === 'bar' ? axisValue(plot, 'value') : null;
  const X = plot.kind === 'bar' ? null : axisValue(plot, 'x');
  const Y = plot.kind === 'bar' ? null : axisValue(plot, 'y');
  plot.points.forEach((q) => {
    const p = toView(q);
    const color = seriesHex(plot, q.seriesId);
    dot(ctx, p, overlay === 'reconstruction' ? 4 : 3, color);
    if (overlay !== 'reconstruction') return;
    const text = V ? fmt(V(q)) : X && Y ? `${fmt(X(q))}, ${fmt(Y(q))}` : '';
    if (text) label(ctx, text, p.x + 6, p.y - 9, color);
  });
  if (overlay === 'reconstruction' && plot.kind === 'bar' && plot.points.length && axisDir(plot.value)) {
    const { categories } = categoriesOf(plot);
    const dir = axisDir(plot.value);
    const ys = plot.points.map((q) => q.y);
    const xs = plot.points.map((q) => q.x);
    for (const c of categories) {
      const p = toView(dir === 'y' ? { x: c.at, y: Math.max(...ys) } : { x: Math.min(...xs), y: c.at });
      label(
        ctx,
        c.name,
        p.x - (dir === 'y' ? ctx.measureText(c.name).width / 2 : ctx.measureText(c.name).width + 10),
        p.y + (dir === 'y' ? 18 : 0),
        AXIS,
      );
    }
  }
}

export function drawPolarPanel(ctx: CanvasRenderingContext2D, toView: ToView, panel: Panel, overlay: string) {
  const polar = panel.polar;
  const c = polar.center;
  if (!c) return;
  const vc = toView(c);
  const scale = toView({ x: c.x + 1, y: c.y }).x - vc.x;
  ctx.strokeStyle = AXIS;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(vc.x - 7, vc.y);
  ctx.lineTo(vc.x + 7, vc.y);
  ctx.moveTo(vc.x, vc.y - 7);
  ctx.lineTo(vc.x, vc.y + 7);
  ctx.stroke();
  const circle = (r: number) => {
    if (!(r > 0)) return;
    ctx.beginPath();
    ctx.arc(vc.x, vc.y, r * scale, 0, 2 * Math.PI);
    ctx.strokeStyle = AXIS;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  };
  ctx.font = 'bold 12px sans-serif';
  ctx.textBaseline = 'middle';
  if (polar.kind === 'pie') {
    const ring = polar.rings[0];
    if (!ring) return circle(polar.radius);
    circle(ring.r1);
    circle(ring.r0);
    for (const s of polar.slices) {
      const a = toView({ x: c.x + ring.r0 * Math.cos(s.a0), y: c.y + ring.r0 * Math.sin(s.a0) });
      const b = toView({ x: c.x + ring.r1 * 1.04 * Math.cos(s.a0), y: c.y + ring.r1 * 1.04 * Math.sin(s.a0) });
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    const total = polar.slices.reduce((t, s) => t + (s.a1 - s.a0), 0) || 1;
    for (const { slice, index } of orderedSlices(polar)) {
      const m = sliceMidAngle(slice);
      const r = ring.r1 * 1.12;
      const p = toView({ x: c.x + r * Math.cos(m), y: c.y + r * Math.sin(m) });
      const pct = (100 * (slice.a1 - slice.a0)) / total;
      const text = overlay === 'reconstruction' ? `${index + 1}: ${pct.toFixed(1)}%` : `${index + 1}`;
      label(ctx, text, p.x - ctx.measureText(text).width / 2, p.y, '#1565ff');
      // The slice's color as the code read it, for matching with the legend.
      const q = toView({ x: c.x + ring.r1 * 1.21 * Math.cos(m), y: c.y + ring.r1 * 1.21 * Math.sin(m) });
      ctx.fillStyle = rgbToHex(slice.rgb);
      ctx.fillRect(q.x - 5, q.y - 5, 10, 10);
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1;
      ctx.strokeRect(q.x - 5, q.y - 5, 10, 10);
    }
    return;
  }
  circle(polar.radius);
  for (const k of polar.radial.ticks) {
    const p = toView(k);
    dot(ctx, p, 5, '#f29900');
    label(ctx, `r ${fmt(k.value)}`, p.x + 8, p.y + 12, '#a35f00');
  }
  for (const k of polar.angleTicks) {
    const p = toView(k);
    dot(ctx, p, 5, '#00a0a0');
    label(ctx, `θ ${fmt(k.value)}`, p.x + 8, p.y + 12, '#006b6b');
  }
  for (const q of polar.points) {
    const s = polar.series.find((x) => x.id === q.seriesId);
    const color = s ? rgbToHex(s.rgb) : '#000';
    const p = toView(q);
    dot(ctx, p, 4, color);
    if (overlay !== 'reconstruction') continue;
    const v = polarCoords(polar, q);
    if (v) label(ctx, `${fmt(v.theta)}, ${fmt(v.r)}`, p.x + 6, p.y - 9, color);
  }
}
