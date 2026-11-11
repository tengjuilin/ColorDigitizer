// The Polar tool: pie and donut charts (slice shares) and polar scatter plots (points as angle and radius). A
// polar panel has a center instead of a grid or a colorbar (panel.polar, types/chart.ts) and renders PDFs at the
// chart resolution.
//
// Pie: the center click snaps onto the pie's circle (refineCircle; Alt, or a miss, takes a second click on the
// edge), Detect slices finds the slices (detectWedges), and the user adds, drags and deletes slice boundaries.
// Slices always tile the ring (polar-model.ts). Pies need no angle ticks: shares and sweeps do not depend on them.
// Polar scatter: radius ticks (distance from the center → value) and angle ticks (direction → angle), then
// points in series, as in the Plot tool.
//
// This file sets up the tool, draws over the image and handles clicks and drags; the cards in cards/ render the
// sidebar. They share `qctx` (cards/polar-context.ts).
import { median } from 'colormeris';
import { angleDiff, normAngle, TAU } from '../../core/polar/angles.ts';
import { circleFromEdge, refineCircle, sampleRgb } from '../../core/polar/circle.ts';
import { detectWedges } from '../../core/polar/wedges.ts';
import type {
  Handle,
  Mode,
  Panel,
  PixelImage,
  Point,
  PolarModeType,
  PolarResult,
  PolarSettings,
  Rgb,
  Series,
  Slice,
  ToolHooks,
  ViewerApi,
  Workspace,
} from '../../types/index.ts';
import { nextName } from '../edit-math.ts';
import { PALETTE } from '../plot/plot-model.ts';
import { CHART_RENDER_SCALE } from '../plot/plot-tool.ts';
import { polarPanelFiles } from '../project/chart-files.ts';
import { newChartId } from '../project/chart-project.ts';
import { formatNumber } from '../project/project-files.ts';
import { isTextEntry } from '../typing.ts';
import { drawHandle, outlinedText, segmentPath, strokeDual } from '../workspace/draw.ts';
import { setPolarToolContext } from './cards/polar-context.ts';
import { focusPolarField } from './cards/polar-focus.ts';
import {
  addBoundary,
  labelRadius,
  moveBoundary,
  orderedSlices,
  polarCoords,
  removeBoundary,
  setPieRadius,
  sliceAtAngle,
  sliceMidAngle,
  slicesFromWedges,
  trustedFit,
} from './polar-model.ts';
import { polarProblem, polarResult } from './polar-result.ts';

/** What is selected on the image: a point, a slice (its name is edited) or a slice boundary (the slice's a0). */
export type PolarSelection = { kind: 'point' | 'slice' | 'edge'; id: string } | null;

export interface PolarToolState {
  selected: PolarSelection;
  /** The series new points go to and the Series card edits. */
  seriesId: string | null;
}

/** What polar-tool.ts shares with the Polar cards (cards/*.tsx, through cards/polar-context.ts). */
export interface PolarToolContext {
  ws: Workspace;
  state: PolarToolState;
  toggleMode: (type: PolarModeType) => void;
  activeSeries: () => Series | null;
  setActiveSeries: (id: string | null) => void;
  /** Adds a series ("Series n") and makes it active. */
  addSeries: () => void;
  select: (sel: PolarSelection) => void;
  /** Deletes the selected point, or the selected boundary (its two slices become one). */
  deleteSelected: () => void;
  detectSlices: () => void;
  seriesColor: (seriesId: string) => string;
}

const hex = (rgb: Rgb) => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
const angleOf = (c: Point, p: Point) => Math.atan2(p.y - c.y, p.x - c.x);
const at = (c: Point, a: number, r: number): Point => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });

export function setupPolarTool(ws: Workspace) {
  const { app, viewer } = ws;
  const state: PolarToolState = { selected: null, seriesId: null };

  const lineColor = () => ws.color('grid') as string;
  const radialColor = () => ws.color('axisX') as string;
  const angleColor = () => ws.color('axisY') as string;
  const img = () => app.imageData as unknown as PixelImage | null;

  const seriesColor = (id: string) => {
    const s = ws.activePanel().polar.series.find((x) => x.id === id);
    return s ? hex(s.rgb) : PALETTE[0];
  };
  function activeSeries() {
    const polar = ws.activePanel().polar;
    return polar.series.find((s) => s.id === state.seriesId) ?? polar.series[0] ?? null;
  }
  function setActiveSeries(id: string | null) {
    state.seriesId = id;
    ws.changed({ light: true });
  }
  // A new series in a commit's panel, colored from the palette by its place; it becomes the active one.
  function newSeries(panel: Panel): Series {
    const list = panel.polar.series;
    const h = PALETTE[list.length % PALETTE.length];
    const s: Series = {
      id: newChartId('s'),
      name: nextName(
        'Series',
        list.map((x) => x.name),
      ),
      rgb: [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16)) as Rgb,
      marker: null,
      hollow: false,
      line: null,
      ignored: [],
    };
    list.push(s);
    state.seriesId = s.id;
    return s;
  }
  function addSeries() {
    ws.commit((p) => newSeries(p));
    focusPolarField('#polar-series-name', true);
  }
  function select(sel: PolarSelection) {
    state.selected = sel;
    ws.changed({ light: true });
  }

  // A slice's color: the per-channel median along its middle angle across the ring (text inside it is ignored).
  function colorFor(polar: PolarSettings) {
    return (a0: number, a1: number): Rgb => {
      const im = img();
      const c = polar.center;
      const ring = polar.rings[0];
      if (!im || !c || !ring) return [128, 128, 128];
      const a = a0 + (a1 - a0) / 2;
      const samples = [0.3, 0.42, 0.54, 0.66, 0.78].map((f) => {
        const q = at(c, a, ring.r0 + f * (ring.r1 - ring.r0));
        return sampleRgb(im, q.x, q.y);
      });
      return [0, 1, 2].map((ch) => Math.round(median(samples.map((s) => s[ch])))) as Rgb;
    };
  }

  function detectSlices() {
    const panel = ws.activePanel();
    const { center, rings } = panel.polar;
    const im = img();
    if (!im || !center || !rings[0]) {
      ws.toast('Place the center first.', true);
      return;
    }
    const wedges = detectWedges(im, center, rings[0]);
    if (!wedges.length) {
      ws.toast('No slices found. Check the center, or add boundaries by hand.', true);
      return;
    }
    const had = panel.polar.slices.length > 0;
    const ringId = rings[0].id;
    ws.commit((p) => {
      p.polar.slices = slicesFromWedges(wedges, ringId, () => newChartId('e'));
    });
    state.selected = null;
    ws.toast(
      `${wedges.length} ${wedges.length === 1 ? 'slice' : 'slices'} found.${had ? ' Undo brings back the earlier ones.' : ''}`,
    );
  }

  const qctx: PolarToolContext = {
    ws,
    state,
    toggleMode,
    activeSeries,
    setActiveSeries,
    addSeries,
    select,
    deleteSelected,
    detectSlices,
    seriesColor,
  };
  setPolarToolContext(qctx);

  const isPie = () => ws.activePanel().polar.kind === 'pie';
  const tickTexts = (what: 'radius' | 'angle') => (m: Mode) => {
    const thing = what === 'radius' ? 'a labelled ring or radius tick' : 'a labelled angle (any point on its spoke)';
    return m.points.length === 0
      ? `Click ${thing}, then type its value.`
      : `Click a second one, far from the first, then type its value.`;
  };

  ws.addTool({
    kind: 'polar',
    label: 'Polar',
    title: 'FigExtract Agents · Polar',
    hiddenSections: ['sec-grid', 'sec-colorbar'],
    minRenderScale: CHART_RENDER_SCALE,
    computeResult: (panel) => polarResult(panel),
    resultKey: (panel) => [panel.polar],
    panelProblem: polarProblem,
    panelFiles: (panels, results, bases) =>
      panels.flatMap((p, i) => (results[i].error ? [] : polarPanelFiles(p, results[i] as PolarResult, bases[i]))),
    hasCalibration: (p) => !!p.polar.center,
    sections: ['sec-polar-chart', 'sec-polar-data', 'sec-polar-results'],
    modeTexts: {
      center: (m) =>
        m.points.length === 0
          ? isPie()
            ? 'Click the middle of the pie or donut; it snaps onto the circle. Hold Alt to place it as clicked.'
            : 'Click the center of the polar plot.'
          : 'Click the outer edge of the pie to set its radius.',
      rtick: tickTexts('radius'),
      atick: tickTexts('angle'),
      boundary: ['Click where a slice boundary is (anywhere along it) to split a slice there.'],
      polarPoint: ['Click each point of the active series.'],
      polarPickSeries: ['Click a legend swatch or a mark of the series to take its color.'],
    },
    onClick,
    hitTest,
    onHandleDrag,
    drawOverlay,
    drawModePreview,
    hoverText,
    onKey,
    reconcile: (panel) => {
      const sel = state.selected;
      const p = panel.polar;
      if (
        sel &&
        !(sel.kind === 'point' ? p.points.some((q) => q.id === sel.id) : p.slices.some((s) => s.id === sel.id))
      )
        state.selected = null;
      if (state.seriesId && !p.series.some((s) => s.id === state.seriesId)) state.seriesId = null;
    },
  } satisfies ToolHooks);

  // ---------------------------------------------------------------- overlay

  function drawOverlay(ctx: CanvasRenderingContext2D, v: ViewerApi, panel: Panel) {
    const polar = panel.polar;
    const c = polar.center;
    if (!c) return;
    ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const sc = v.toScreen(c);
    const ring = polar.rings[0];
    if (polar.kind === 'pie') {
      for (const r of ring ? [ring.r1, ring.r0] : [polar.radius]) {
        if (!(r > 0)) continue;
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, r * v.scale, 0, TAU);
        strokeDual(ctx, lineColor(), 1, [6, 4]);
      }
      if (ring) drawSlices(ctx, v, polar, c, ring);
    } else {
      drawRadialTicks(ctx, v, polar, c);
      drawAngleTicks(ctx, v, polar, c);
      for (const q of polar.points) {
        const s = v.toScreen(q);
        const sel = state.selected?.kind === 'point' && state.selected.id === q.id;
        ctx.beginPath();
        ctx.arc(s.x, s.y, sel ? 6 : 4, 0, TAU);
        if (sel) {
          ctx.fillStyle = seriesColor(q.seriesId);
          ctx.fill();
        }
        strokeDual(ctx, seriesColor(q.seriesId), sel ? 2 : 1.5);
      }
    }
    drawHandle(ctx, v, c, lineColor(), 'circle');
  }

  // Slice boundaries as lines across the ring with a handle on the rim; the row number of each slice at its middle
  // (names are not drawn: they would cover the figure's labels). The selected slice is outlined.
  function drawSlices(
    ctx: CanvasRenderingContext2D,
    v: ViewerApi,
    polar: PolarSettings,
    c: Point,
    ring: { r0: number; r1: number },
  ) {
    const color = lineColor();
    const sel = state.selected;
    const sc = v.toScreen(c);
    if (sel?.kind === 'slice') {
      const s = polar.slices.find((x) => x.id === sel.id);
      if (s) {
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, ring.r1 * v.scale, s.a0, s.a1);
        ctx.arc(sc.x, sc.y, ring.r0 * v.scale, s.a1, s.a0, true);
        ctx.closePath();
        strokeDual(ctx, color, 3);
      }
    }
    for (const s of polar.slices) {
      const edgeSel = sel?.kind === 'edge' && sel.id === s.id;
      segmentPath(ctx, v, at(c, s.a0, ring.r0), at(c, s.a0, ring.r1));
      strokeDual(ctx, color, edgeSel ? 3 : 1.5);
      drawHandle(ctx, v, at(c, s.a0, ring.r1), color, edgeSel ? 'square' : 'circle');
    }
    const im = img();
    for (const { slice, index } of orderedSlices(polar)) {
      const t = String(index + 1);
      const w = ctx.measureText(t).width;
      // Text box (11 px font, 3 px outline) in page px, half sizes.
      const half = { w: (w / 2 + 3) / v.scale, h: 9 / v.scale };
      const mid = sliceMidAngle(slice);
      const q = v.toScreen(at(c, mid, labelRadius(im, c, mid, ring, slice.rgb, half)));
      outlinedText(ctx, t, q.x - w / 2, q.y, color);
    }
  }

  // Radius ticks: the circle through each, its handle and value.
  function drawRadialTicks(ctx: CanvasRenderingContext2D, v: ViewerApi, polar: PolarSettings, c: Point) {
    const color = radialColor();
    const sc = v.toScreen(c);
    for (const k of polar.radial.ticks) {
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, Math.hypot(k.x - c.x, k.y - c.y) * v.scale, 0, TAU);
      strokeDual(ctx, color, 1, [4, 4]);
      drawHandle(ctx, v, k, color, 'circle');
      if (Number.isFinite(k.value)) {
        const s = v.toScreen(k);
        outlinedText(ctx, formatNumber(k.value), s.x + 9, s.y, color);
      }
    }
  }

  // Angle ticks: the ray from the center through each, its handle and value.
  function drawAngleTicks(ctx: CanvasRenderingContext2D, v: ViewerApi, polar: PolarSettings, c: Point) {
    const color = angleColor();
    for (const k of polar.angleTicks) {
      segmentPath(ctx, v, c, k);
      strokeDual(ctx, color, 1, [4, 4]);
      drawHandle(ctx, v, k, color, 'circle');
      if (Number.isFinite(k.value)) {
        const s = v.toScreen(k);
        outlinedText(ctx, `${formatNumber(k.value)}${polar.angleUnit === 'deg' ? '°' : ''}`, s.x + 9, s.y, color);
      }
    }
  }

  function drawModePreview(ctx: CanvasRenderingContext2D, v: ViewerApi, m: Mode, hover: Point | undefined) {
    if (!hover) return;
    const polar = ws.activePanel().polar;
    const c = polar.center;
    if (m.type === 'boundary' && c && polar.rings[0]) {
      const ring = polar.rings[0];
      const a = angleOf(c, hover);
      segmentPath(ctx, v, at(c, a, ring.r0), at(c, a, ring.r1));
      strokeDual(ctx, lineColor(), 1.5, [6, 4]);
      return;
    }
    if (m.type === 'center' && m.points.length === 1) {
      const c0 = m.points[0];
      const sc = v.toScreen(c0);
      drawHandle(ctx, v, c0, lineColor(), 'circle');
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, Math.hypot(hover.x - c0.x, hover.y - c0.y) * v.scale, 0, TAU);
      strokeDual(ctx, lineColor(), 1, [6, 4]);
      return;
    }
    if (m.type === 'rtick' && c) {
      const sc = v.toScreen(c);
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, Math.hypot(hover.x - c.x, hover.y - c.y) * v.scale, 0, TAU);
      strokeDual(ctx, radialColor(), 1, [4, 4]);
    }
    if (m.type === 'atick' && c) {
      segmentPath(ctx, v, c, hover);
      strokeDual(ctx, angleColor(), 1, [4, 4]);
    }
    if (m.type === 'polarPoint') drawHandle(ctx, v, hover, seriesColor(activeSeries()?.id ?? ''), 'circle');
  }

  // Under the pointer: a pie's slice (row number, name, share); a polar plot's angle and radius.
  function hoverText(panel: Panel, _cell: unknown, p: Point) {
    const polar = panel.polar;
    const c = polar.center;
    if (!c) return '';
    if (polar.kind === 'pie') {
      const s = sliceAtAngle(polar.slices, angleOf(c, p));
      const row = s && orderedSlices(polar).find((o) => o.slice.id === s.id);
      return row ? `${row.index + 1}. ${row.name}, ${(((s.a1 - s.a0) / TAU) * 100).toFixed(1)}%` : '';
    }
    const q = polarCoords(polar, p);
    if (!q) return '';
    return `θ ${formatNumber(q.theta)}${polar.angleUnit === 'deg' ? '°' : ''}, r ${formatNumber(q.r)}`;
  }

  // ---------------------------------------------------------------- clicks and drags

  function onClick(mode: Mode | null, p: Point, e: PointerEvent) {
    const polar = ws.activePanel().polar;
    if (mode?.type === 'center') return clickCenter(mode, p, e);
    if (mode && mode.type !== 'polarPickSeries' && !polar.center) {
      ws.toast('Place the center first.', true);
      return true;
    }
    if (mode?.type === 'rtick' || mode?.type === 'atick') {
      const radial = mode.type === 'rtick';
      const id = newChartId(radial ? 'k' : 'a');
      // The first click of the mode starts the ticks over when there are two already.
      ws.commit((pn) => {
        const q = pn.polar;
        const list = radial ? q.radial.ticks : q.angleTicks;
        if (mode.points.length === 0 && list.length >= 2) list.length = 0;
        list.push({ id, x: p.x, y: p.y, value: Number.NaN });
      });
      mode.points.push(p);
      const list = radial ? ws.activePanel().polar.radial.ticks : ws.activePanel().polar.angleTicks;
      if (list.length >= 2) ws.setMode(null);
      else ws.updateModebar();
      focusPolarField(`#polar-${radial ? 'radius' : 'angle'}-values input[data-id="${id}"]`, true);
      return true;
    }
    if (mode?.type === 'boundary') {
      const ring = polar.rings[0];
      if (!ring) return true;
      const c = polar.center!;
      const r = Math.hypot(p.x - c.x, p.y - c.y);
      const tol = 6 / viewer.scale;
      if (r < ring.r0 - tol || r > ring.r1 + tol) {
        ws.toast('Click inside the ring, on the boundary.', true);
        return true;
      }
      const before = polar.slices.length;
      const a = angleOf(c, p);
      ws.commit((pn) => {
        pn.polar.slices = addBoundary(pn.polar.slices, ring.id, a, colorFor(pn.polar), () => newChartId('e'));
      });
      if (ws.activePanel().polar.slices.length === before && before > 0) ws.toast('A boundary is already there.', true);
      return true;
    }
    if (mode?.type === 'polarPickSeries') {
      const im = img();
      if (!im) return true;
      const rgb = sampleRgb(im, p.x, p.y).map(Math.round) as Rgb;
      const id = activeSeries()?.id;
      ws.commit((pn) => {
        const s = pn.polar.series.find((x) => x.id === id) ?? newSeries(pn);
        s.rgb = rgb;
      });
      ws.setMode(null);
      return true;
    }
    if (mode?.type === 'polarPoint') {
      const seriesId = activeSeries()?.id;
      const id = newChartId('e');
      ws.commit((pn) => {
        const s = pn.polar.series.find((x) => x.id === seriesId) ?? newSeries(pn);
        pn.polar.points.push({
          id,
          seriesId: s.id,
          x: p.x,
          y: p.y,
          categoryId: null,
          err: { x: { lo: null, hi: null }, y: { lo: null, hi: null } },
          src: 'user',
        });
      });
      state.selected = { kind: 'point', id };
      return true;
    }
    if (mode) return false;
    // No mode: select what is under the click (a boundary, a point, a slice), or nothing.
    const tol = 6 / viewer.scale;
    const edge = edgeAt(polar, p, tol);
    const q = edge ? null : pointAt(polar, p, tol);
    const s = edge || q || !polar.center ? null : sliceUnder(polar, p);
    state.selected = edge
      ? { kind: 'edge', id: edge.id }
      : q
        ? { kind: 'point', id: q.id }
        : s
          ? { kind: 'slice', id: s.id }
          : null;
    if (q) state.seriesId = q.seriesId;
    ws.changed({ light: true });
    return true;
  }

  // The center: on a pie the click snaps onto the circle (center, radius and hole). Alt, or no circle found,
  // keeps the click and asks for a second click on the edge for the radius.
  function clickCenter(mode: Mode, p: Point, e: PointerEvent) {
    const pie = isPie();
    // Second click: the edge. The circle is fitted through it (circleFromEdge: text in a donut's hole, or a click
    // a third of the radius off, fails the first fit but not this one); Alt, or no clean circle there, keeps the
    // first click as the center. One commit for both; a kept donut hole stays when the radius still holds it.
    if (mode.points.length === 1) {
      const c = mode.points[0];
      const r = Math.hypot(p.x - c.x, p.y - c.y);
      const im = img();
      const fit = pie && !e?.altKey && im && r > 0 ? circleFromEdge(im, c, p) : null;
      ws.toast('');
      if (fit) setCircle(fit.center, fit.r, fit.rIn);
      else {
        const hole = ws.activePanel().polar.rings[0]?.r0 ?? 0;
        setCircle(c, r, hole < r ? hole : 0);
        // Say so: a circle around the clicks looks plausible but is wrong when they missed (testers took it as
        // found). Alt asked for exactly this, so no message then.
        if (pie && !e?.altKey)
          ws.toast(
            'No circle passes through that edge click; the circle is set from your clicks. Drag the center or the circle to fit.',
            true,
          );
      }
      ws.setMode(null);
      return true;
    }
    const im = img();
    const fit = pie && !e?.altKey && im ? refineCircle(im, { center: p }) : null;
    // Only a clean fit near the click: one from a click far off the middle can land on the wrong circle.
    if (fit && trustedFit(p, fit)) {
      setCircle(fit.center, fit.r, fit.rIn);
      ws.setMode(null);
      return true;
    }
    if (!pie) {
      setCircle(p, ws.activePanel().polar.radius, 0);
      ws.setMode(null);
      return true;
    }
    if (!e?.altKey) ws.toast('The circle around the click is unclear. Click the pie’s edge.');
    mode.points.push(p);
    ws.updateModebar();
    return true;
  }

  function setCircle(center: Point, r: number, rIn: number) {
    ws.commit((pn) => {
      const q = pn.polar;
      q.center = { x: center.x, y: center.y };
      q.radius = r;
      if (q.kind !== 'pie' || !(r > 0)) return;
      const ring = q.rings[0];
      if (ring) Object.assign(ring, { r0: rIn, r1: r });
      else q.rings = [{ id: newChartId('g'), r0: rIn, r1: r, total: null }];
    });
  }

  function pointAt(polar: PolarSettings, p: Point, tol: number) {
    if (polar.kind === 'pie') return null;
    let best: { q: PolarSettings['points'][number]; d: number } | null = null;
    for (const q of polar.points) {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d <= tol && (!best || d < best.d)) best = { q, d };
    }
    return best?.q ?? null;
  }

  // The slice whose a0 boundary line (across the ring) passes within tol of p.
  function edgeAt(polar: PolarSettings, p: Point, tol: number): Slice | null {
    const c = polar.center;
    const ring = polar.rings[0];
    if (polar.kind !== 'pie' || !c || !ring) return null;
    const r = Math.hypot(p.x - c.x, p.y - c.y);
    if (r < ring.r0 - tol || r > ring.r1 + tol) return null;
    let best: { s: Slice; d: number } | null = null;
    for (const s of polar.slices) {
      const d = Math.abs(Math.sin(angleDiff(angleOf(c, p), s.a0))) * r;
      if (d <= tol && Math.abs(angleDiff(angleOf(c, p), s.a0)) < Math.PI / 2 && (!best || d < best.d)) best = { s, d };
    }
    return best?.s ?? null;
  }

  function sliceUnder(polar: PolarSettings, p: Point): Slice | null {
    const c = polar.center!;
    const ring = polar.rings[0];
    const r = Math.hypot(p.x - c.x, p.y - c.y);
    if (polar.kind !== 'pie' || !ring || r < ring.r0 || r > ring.r1) return null;
    return sliceAtAngle(polar.slices, angleOf(c, p)) ?? null;
  }

  // Cursor distance minus the grabbed circle's radius at the press (hitTest), kept through its drag.
  let grabOffset = 0;

  function hitTest(p: Point, tol: number): Handle | null {
    const type = app.mode?.type;
    if (type && type !== 'polarPoint' && type !== 'boundary') return null;
    const polar = ws.activePanel().polar;
    const c = polar.center;
    if (!c) return null;
    if (Math.hypot(c.x - p.x, c.y - p.y) <= tol) return { kind: 'polarCenter' };
    if (polar.kind !== 'pie')
      for (const which of ['radial', 'angle'] as const)
        for (const k of which === 'radial' ? polar.radial.ticks : polar.angleTicks)
          if (Math.hypot(k.x - p.x, k.y - p.y) <= tol) return { kind: 'polarTick', which, id: k.id };
    const edge = edgeAt(polar, p, tol);
    if (edge) return { kind: 'sliceEdge', id: edge.id };
    const circle = pieCircleAt(polar, p, tol);
    if (circle) {
      // The press is the last hit test before a drag: keep the cursor's distance off the circle, so the circle
      // moves with the drag instead of jumping onto the cursor (a grab 8 px off jumped by 8 px).
      const ring = polar.rings[0];
      if (ring) grabOffset = Math.hypot(p.x - c.x, p.y - c.y) - (circle === 'outer' ? ring.r1 : ring.r0);
      return { kind: 'pieCircle', which: circle };
    }
    const q = pointAt(polar, p, tol);
    return q ? { kind: 'polarPoint', id: q.id } : null;
  }

  // A pie's outer circle, or its hole's (a pie with no hole has none to drag: the Hole field sets it).
  function pieCircleAt(polar: PolarSettings, p: Point, tol: number): 'outer' | 'hole' | null {
    const c = polar.center;
    const ring = polar.rings[0];
    if (polar.kind !== 'pie' || !c || !ring) return null;
    const r = Math.hypot(p.x - c.x, p.y - c.y);
    // A thin circle is hard to grab with a handle's band (a drag a few px off panned the image instead): 1.5×.
    const band = 1.5 * tol;
    if (Math.abs(r - ring.r1) <= band) return 'outer';
    if (ring.r0 > 0 && Math.abs(r - ring.r0) <= band) return 'hole';
    return null;
  }

  function onHandleDrag(handle: Handle, p: Point) {
    const polar = ws.activePanel().polar;
    if (handle.kind === 'polarCenter') polar.center = { x: p.x, y: p.y };
    else if (handle.kind === 'pieCircle') {
      const c = polar.center;
      if (c) setPieRadius(polar, handle.which, Math.hypot(p.x - c.x, p.y - c.y) - grabOffset);
    } else if (handle.kind === 'polarTick') {
      const list = handle.which === 'radial' ? polar.radial.ticks : polar.angleTicks;
      const k = list.find((x) => x.id === handle.id);
      if (k) Object.assign(k, { x: p.x, y: p.y });
    } else if (handle.kind === 'sliceEdge') {
      const s = polar.slices.find((x) => x.id === handle.id);
      if (!s || !polar.center) return;
      polar.slices = moveBoundary(polar.slices, s.a0, angleOf(polar.center, p), colorFor(polar));
      state.selected = { kind: 'edge', id: handle.id };
    } else if (handle.kind === 'polarPoint') {
      const q = polar.points.find((x) => x.id === handle.id);
      if (!q) return;
      Object.assign(q, { x: p.x, y: p.y });
      state.selected = { kind: 'point', id: q.id };
      state.seriesId = q.seriesId;
    } else return;
    ws.changed({ light: true });
  }

  function deleteSelected() {
    const sel = state.selected;
    if (!sel || sel.kind === 'slice') return;
    if (sel.kind === 'point') {
      ws.commit((p) => {
        p.polar.points = p.polar.points.filter((q) => q.id !== sel.id);
      });
      ws.toast('Point deleted. Undo brings it back.');
    } else {
      const s = ws.activePanel().polar.slices.find((x) => x.id === sel.id);
      if (!s) return;
      const a = normAngle(s.a0);
      ws.commit((p) => {
        p.polar.slices = removeBoundary(p.polar.slices, a, colorFor(p.polar));
      });
      ws.toast('Boundary deleted. Undo brings it back.');
    }
    state.selected = null;
  }

  function onKey(e: KeyboardEvent) {
    if (isTextEntry(e.target) || e.metaKey || e.ctrlKey || !app.sourceCanvas) return false;
    const sel = state.selected;
    if (
      (!app.mode || app.mode.type === 'polarPoint' || app.mode.type === 'boundary') &&
      (e.key === 'Delete' || e.key === 'Backspace') &&
      sel &&
      sel.kind !== 'slice'
    ) {
      e.preventDefault();
      deleteSelected();
      return true;
    }
    return false;
  }

  function toggleMode(type: PolarModeType) {
    if (app.mode?.type === type) return ws.setMode(null);
    const pie = isPie();
    const pieOnly = type === 'boundary';
    const scatterOnly = type === 'rtick' || type === 'atick' || type === 'polarPoint' || type === 'polarPickSeries';
    if ((pieOnly && !pie) || (scatterOnly && pie)) {
      ws.toast(`Set the chart type to ${pieOnly ? 'Pie' : 'Polar scatter'} first.`, true);
      return;
    }
    if (type !== 'center' && !ws.activePanel().polar.center) {
      ws.toast('Place the center first.', true);
      return;
    }
    ws.setMode(type);
    // Points and boundaries are added until Done.
    if (type === 'polarPoint' || type === 'boundary') {
      app.mode!.done = true;
      ws.updateModebar();
    }
  }
  for (const [id, type] of [
    ['polarCenter', 'center'],
    ['polarRadiusTicks', 'rtick'],
    ['polarAngleTicks', 'atick'],
    ['polarBoundary', 'boundary'],
    ['polarAddPoints', 'polarPoint'],
    ['polarPickColor', 'polarPickSeries'],
  ] as const)
    ws.addHotkey(id, () => toggleMode(type), { tool: 'polar' });
  ws.addHotkey(
    'polarDetect',
    () => {
      if (isPie()) detectSlices();
    },
    { tool: 'polar' },
  );
}
