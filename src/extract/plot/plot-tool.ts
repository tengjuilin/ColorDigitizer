// The Plot tool: bar and box, scatter and line plots, read from points the user places. The plot type sets the
// axes: a bar plot has one value axis (its categories come from where the points are), a scatter or line plot
// x and y. Each axis is two calibration points with typed values (plot-model.ts reads values along the page
// direction they lie apart in). Points belong to series and are added, dragged and deleted by hand; nothing is
// detected. Calibration points snap to the nearest tick mark (Settings → Matching, Alt places as clicked).
//
// This file sets up the tool, draws over the image and handles clicks and drags; the cards in cards/ render
// the sidebar. They share `pctx` (cards/plot-context.ts).
import { snapToAxisTick } from '../../core/chart/axis-lines.ts';
import { readPixel } from '../../core/grid.ts';
import type {
  AxisModeType,
  Handle,
  Mode,
  ModeType,
  Panel,
  PixelImage,
  PlotAxis,
  PlotModeType,
  PlotResult,
  PlotSeries,
  Point,
  ToolHooks,
  ViewerApi,
  Workspace,
} from '../../types/index.ts';
import { nextName } from '../edit-math.ts';
import { plotPanelFiles } from '../project/chart-files.ts';
import { newChartId } from '../project/chart-project.ts';
import { createAxisTick } from '../project/project.ts';
import { formatNumber } from '../project/project-files.ts';
import { isTextEntry } from '../typing.ts';
import { drawHandle, outlinedText, segmentPath, strokeDual } from '../workspace/draw.ts';
import { setPlotToolContext } from './cards/plot-context.ts';
import { focusPlotField } from './cards/plot-focus.ts';
import {
  AXIS_DEFAULTS,
  AXIS_NAMES,
  axesOf,
  axisDir,
  axisValue,
  categoriesOf,
  type PlotAxisKey,
  plotProblem,
  plotResult,
  sameGroupPoint,
  seriesHex,
  settleAxisDefaults,
} from './plot-model.ts';

// 432 dpi: twice the heatmap default (216 dpi), so 1 px lines and 5 px markers are 2 and 10 px.
export const CHART_RENDER_SCALE = 6;

/** The modes of the Plot tool: a calibration mode per axis, adding points, picking a series color. */
export type PlotMode = PlotModeType | AxisModeType;
const CAL_MODE: Record<PlotAxisKey, PlotMode> = { value: 'vtick', x: 'xtick', y: 'ytick' };
const calKeyOf = (type: ModeType | undefined): PlotAxisKey | null =>
  type === 'vtick' ? 'value' : type === 'xtick' ? 'x' : type === 'ytick' ? 'y' : null;

export interface PlotToolState {
  /** The selected point (drawn filled; Delete removes it). */
  selected: string | null;
  /** The series new points go to and the Datasets card edits. */
  seriesId: string | null;
}

/** What plot-tool.ts shares with the Plot cards (cards/*.tsx, through cards/plot-context.ts). */
export interface PlotToolContext {
  ws: Workspace;
  state: PlotToolState;
  toggleMode: (type: PlotMode) => void;
  /** The active series of the active panel (the first one when none is chosen). */
  activeSeries: () => PlotSeries | null;
  setActiveSeries: (id: string | null) => void;
  /** Adds a series (a legend group, named "Legend group n") and makes it active. */
  addSeries: () => void;
  deleteSelected: () => void;
  seriesColor: (seriesId: string) => string;
}

export function setupPlotTool(ws: Workspace) {
  const { app, viewer } = ws;
  const state: PlotToolState = { selected: null, seriesId: null };

  const axisColor = (key: PlotAxisKey) => ws.color(key === 'x' ? 'axisX' : 'axisY') as string;
  const seriesColor = (id: string) => seriesHex(ws.activePanel().plot, id);

  function activeSeries() {
    const plot = ws.activePanel().plot;
    return plot.series.find((s) => s.id === state.seriesId) ?? plot.series[0] ?? null;
  }
  function setActiveSeries(id: string | null) {
    state.seriesId = id;
    ws.changed({ light: true });
  }
  // A new series in a commit's panel; it becomes the active one.
  function newSeries(panel: Panel): PlotSeries {
    const s: PlotSeries = {
      id: newChartId('s'),
      name: nextName(
        'Legend group',
        panel.plot.series.map((x) => x.name),
      ),
      rgb: null,
    };
    panel.plot.series.push(s);
    state.seriesId = s.id;
    return s;
  }
  function addSeries() {
    ws.commit((p) => newSeries(p));
    focusPlotField('#series-name', true);
  }

  const pctx: PlotToolContext = {
    ws,
    state,
    toggleMode,
    activeSeries,
    setActiveSeries,
    addSeries,
    deleteSelected,
    seriesColor,
  };
  setPlotToolContext(pctx);

  // Mode texts count the points placed in this mode; the second asks for a tick far from the first, since two
  // points close together give a steep, error-prone calibration.
  const calTexts = (key: PlotAxisKey) => (m: Mode) =>
    m.points.length === 0
      ? `Click a labelled tick on the ${AXIS_NAMES[key]} axis, then type its value. Hold Alt to place it without snapping.`
      : `Click a second labelled tick on the ${AXIS_NAMES[key]} axis, far from the first, then type its value.`;

  ws.addTool({
    kind: 'plot',
    label: 'Plot',
    title: 'FigExtract Agents · Plot',
    hiddenSections: ['sec-grid', 'sec-colorbar'],
    minRenderScale: CHART_RENDER_SCALE,
    computeResult: (panel) => plotResult(panel),
    resultKey: (panel) => [panel.plot],
    panelProblem: plotProblem,
    panelFiles: (panels, results, bases) =>
      panels.flatMap((p, i) => (results[i].error ? [] : plotPanelFiles(p, results[i] as PlotResult, bases[i]))),
    hasCalibration: (p) =>
      p.plot.value.points.length + p.plot.x.points.length + p.plot.y.points.length + p.plot.series.length > 0,
    sections: ['sec-plot-axes', 'sec-plot-data', 'sec-plot-results'],
    modeTexts: {
      vtick: calTexts('value'),
      xtick: calTexts('x'),
      ytick: calTexts('y'),
      point: () =>
        ws.activePanel().plot.kind === 'bar'
          ? 'Click the legend group’s center value in each axes group: a bar top, a mean or a median. Clicking an axes group again moves its point.'
          : 'Click each point of the legend group: a marker or a point on the line.',
      pickColor: ['Click a legend swatch or a mark of the legend group to take its color.'],
    },
    onClick,
    hitTest,
    onHandleDrag,
    drawOverlay,
    drawModePreview,
    hoverText,
    onKey,
    reconcile: (panel) => {
      if (state.selected && !panel.plot.points.some((q) => q.id === state.selected)) state.selected = null;
      if (state.seriesId && !panel.plot.series.some((s) => s.id === state.seriesId)) state.seriesId = null;
    },
  } satisfies ToolHooks);

  // ---------------------------------------------------------------- snapping

  // A calibration point moves onto the nearest tick mark within 8 screen px of an axis line (Settings: on by
  // default); Alt places it where clicked.
  function snap(p: Point, alt = false): Point {
    const img = app.imageData;
    if (alt || !img || !ws.settings.plot.snap) return p;
    const r = 8 / viewer.scale;
    return snapToAxisTick(img as unknown as PixelImage, p, Math.max(3, r), Math.max(2, r)) ?? p;
  }

  // ---------------------------------------------------------------- overlay

  function drawOverlay(ctx: CanvasRenderingContext2D, v: ViewerApi, panel: Panel) {
    const plot = panel.plot;
    ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    for (const key of axesOf(plot)) drawAxis(ctx, v, plot[key], key);
    for (const q of plot.points) {
      const s = v.toScreen(q);
      const sel = q.id === state.selected;
      ctx.beginPath();
      ctx.arc(s.x, s.y, sel ? 6 : 4, 0, Math.PI * 2);
      if (sel) {
        ctx.fillStyle = seriesColor(q.seriesId);
        ctx.fill();
      }
      strokeDual(ctx, seriesColor(q.seriesId), sel ? 2 : 1.5);
    }
    drawCategories(ctx, v, panel);
  }

  // An axis: its calibration points as handles with their values beside them, and the line between them.
  function drawAxis(ctx: CanvasRenderingContext2D, v: ViewerApi, axis: PlotAxis, key: PlotAxisKey) {
    const c = axisColor(key);
    const [a, b] = axis.points;
    if (a && b) {
      segmentPath(ctx, v, a, b);
      strokeDual(ctx, c, 1.5, [6, 4]);
    }
    // Labels go beside the line: right of a vertical axis' points, below a horizontal axis' points.
    const dir = axisDir(axis) ?? (key === 'x' ? 'x' : 'y');
    for (const k of axis.points) {
      drawHandle(ctx, v, k, c, 'circle');
      if (!Number.isFinite(k.value)) continue;
      const s = v.toScreen(k);
      const text = formatNumber(k.value);
      if (dir === 'y') outlinedText(ctx, text, s.x + 9, s.y, c);
      else outlinedText(ctx, text, s.x - ctx.measureText(text).width / 2, s.y + 14, c);
    }
  }

  // A bar plot's category names past each category's outermost point (above vertical bars, right of
  // horizontal ones), so the user can check the grouping without the label covering the bars.
  function drawCategories(ctx: CanvasRenderingContext2D, v: ViewerApi, panel: Panel) {
    const plot = panel.plot;
    const dir = axisDir(plot.value);
    if (plot.kind !== 'bar' || !dir || !plot.points.length) return;
    const { categories, of } = categoriesOf(plot);
    const c = axisColor('value');
    categories.forEach((cat, i) => {
      const pts = plot.points.filter((q) => of.get(q.id) === i);
      if (dir === 'y') {
        const s = v.toScreen({ x: cat.at, y: Math.min(...pts.map((q) => q.y)) });
        outlinedText(ctx, cat.name, s.x - ctx.measureText(cat.name).width / 2, s.y - 14, c);
      } else {
        const s = v.toScreen({ x: Math.max(...pts.map((q) => q.x)), y: cat.at });
        outlinedText(ctx, cat.name, s.x + 12, s.y, c);
      }
    });
  }

  function drawModePreview(ctx: CanvasRenderingContext2D, v: ViewerApi, m: Mode, hover: Point | undefined) {
    if (!hover) return;
    const key = calKeyOf(m.type);
    if (key) {
      const q = snap(hover);
      const first = ws.activePanel().plot[key].points[0];
      // While placing the second point, the line from the first.
      if (m.points.length === 1 && first) {
        segmentPath(ctx, v, first, q);
        strokeDual(ctx, axisColor(key), 1.5, [6, 4]);
      }
      drawHandle(ctx, v, q, axisColor(key), 'circle');
      return;
    }
    if (m.type === 'point') {
      const s = activeSeries();
      drawHandle(ctx, v, hover, seriesHex(ws.activePanel().plot, s?.id ?? ''), 'circle');
    }
  }

  // Values under the pointer: the value (bar plots), or x and y.
  function hoverText(panel: Panel, _cell: unknown, p: Point) {
    const plot = panel.plot;
    if (plot.kind === 'bar') {
      const V = axisValue(plot, 'value');
      return V ? `value ${formatNumber(V(p))}` : '';
    }
    const X = axisValue(plot, 'x');
    const Y = axisValue(plot, 'y');
    return [X && `x ${formatNumber(X(p))}`, Y && `y ${formatNumber(Y(p))}`].filter(Boolean).join(', ');
  }

  // ---------------------------------------------------------------- clicks and drags

  function onClick(mode: Mode | null, p: Point, e: PointerEvent) {
    const key = calKeyOf(mode?.type);
    if (mode && key) {
      const at = snap(p, e?.altKey);
      const tick = createAxisTick(at);
      // The first click of the mode starts the axis over when it already has both points. A new point
      // starts at 0 (first) or 1 (second), so the axis gives values before anything is typed.
      ws.commit((pn) => {
        const axis = pn.plot[key];
        if (mode.points.length === 0 && axis.points.length >= 2) axis.points = [];
        tick.value = AXIS_DEFAULTS[Math.min(axis.points.length, 1)];
        axis.points.push(tick);
        settleAxisDefaults(axis);
      });
      mode.points.push(at);
      if (ws.activePanel().plot[key].points.length >= 2) ws.setMode(null);
      else ws.updateModebar();
      // Selected, so typing replaces the default.
      focusPlotField(`#plot-${key}-values input[data-id="${tick.id}"]`, true);
      return true;
    }
    if (mode?.type === 'pickColor') {
      const img = app.imageData;
      if (!img) return true;
      const rgb = readPixel(img as unknown as PixelImage, p.x, p.y);
      const id = activeSeries()?.id;
      ws.commit((pn) => {
        const s = pn.plot.series.find((x) => x.id === id) ?? newSeries(pn);
        s.rgb = rgb;
      });
      ws.setMode(null);
      return true;
    }
    if (mode?.type === 'point') {
      const seriesId = activeSeries()?.id;
      // A bar plot's series has one point per axes group: a click on one it already has moves that point.
      const same = seriesId ? sameGroupPoint(ws.activePanel().plot, seriesId, p, 15 / viewer.scale) : null;
      const id = same ?? newChartId('e');
      ws.commit((pn) => {
        const q = same && pn.plot.points.find((x) => x.id === same);
        if (q) return Object.assign(q, { x: p.x, y: p.y });
        // The first point of a panel with no series makes one.
        const s = pn.plot.series.find((x) => x.id === seriesId) ?? newSeries(pn);
        pn.plot.points.push({ id, seriesId: s.id, x: p.x, y: p.y });
      });
      state.selected = id;
      return true;
    }
    if (mode) return false;
    // No mode: a click selects the point under it (or nothing), and its series.
    const q = pointAt(ws.activePanel(), p, 6 / viewer.scale);
    state.selected = q?.id ?? null;
    if (q) state.seriesId = q.seriesId;
    ws.changed({ light: true });
    return true;
  }

  function pointAt(panel: Panel, p: Point, tol: number) {
    let best: { q: Panel['plot']['points'][number]; d: number } | null = null;
    for (const q of panel.plot.points) {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d <= tol && (!best || d < best.d)) best = { q, d };
    }
    return best?.q ?? null;
  }

  function hitTest(p: Point, tol: number): Handle | null {
    const type = app.mode?.type;
    if (type && type !== 'point') return null;
    const panel = ws.activePanel();
    for (const key of axesOf(panel.plot))
      for (const k of panel.plot[key].points)
        if (Math.hypot(k.x - p.x, k.y - p.y) <= tol) return { kind: 'plotCal', axis: key, id: k.id };
    const q = pointAt(panel, p, tol);
    return q ? { kind: 'chartPoint', id: q.id } : null;
  }

  function onHandleDrag(handle: Handle, p: Point, e: PointerEvent) {
    const plot = ws.activePanel().plot;
    if (handle.kind === 'plotCal') {
      const k = plot[handle.axis].points.find((x) => x.id === handle.id);
      if (k) Object.assign(k, snap(p, e?.altKey));
      ws.changed({ light: true });
      return;
    }
    if (handle.kind !== 'chartPoint') return;
    const q = plot.points.find((x) => x.id === handle.id);
    if (!q) return;
    Object.assign(q, { x: p.x, y: p.y });
    state.selected = q.id;
    state.seriesId = q.seriesId;
    ws.changed({ light: true });
  }

  function deleteSelected() {
    const id = state.selected;
    if (!id) return;
    ws.commit((p) => {
      p.plot.points = p.plot.points.filter((q) => q.id !== id);
    });
    state.selected = null;
    ws.toast('Point deleted. Undo brings it back.');
  }

  function onKey(e: KeyboardEvent) {
    if (isTextEntry(e.target) || e.metaKey || e.ctrlKey || !app.sourceCanvas) return false;
    if ((!app.mode || app.mode.type === 'point') && (e.key === 'Delete' || e.key === 'Backspace') && state.selected) {
      e.preventDefault();
      deleteSelected();
      return true;
    }
    return false;
  }

  function toggleMode(type: PlotMode) {
    if (app.mode?.type === type) return ws.setMode(null);
    const key = calKeyOf(type);
    if (key && !axesOf(ws.activePanel().plot).includes(key)) {
      ws.toast(
        key === 'value' ? 'Set the plot type to Bar or box first.' : 'Set the plot type to Scatter or Line first.',
        true,
      );
      return;
    }
    ws.setMode(type);
    // Points are added until Done.
    if (type === 'point') {
      app.mode!.done = true;
      ws.updateModebar();
    }
  }
  for (const [id, type] of [
    ['plotValueAxis', CAL_MODE.value],
    ['plotXtick', CAL_MODE.x],
    ['plotYtick', CAL_MODE.y],
    ['plotAddPoints', 'point'],
    ['plotPickColor', 'pickColor'],
  ] as const)
    ws.addHotkey(id, () => toggleMode(type), { tool: 'plot' });
}
