// Editing the axes of a plot area on the image (Map tool): the Add x / y ticks modes, tick handles and their
// value labels, axis breaks, the preview line while placing a tick, and dragging a tick along its edge. A tool
// makes one editor with `axisOf` (where its axes live: panel.map) and calls it from its hooks; the Axes card
// (axes-card.tsx) finds the active tool's editor with `axisEditorFor`.

import { sideEdgePoint } from '@/core/imaging/axis-frame.ts';
import { bilinear } from '@/core/imaging/grid.ts';
import { createAxisTick } from '@/core/project/project.ts';
import { drawHandle, outlinedText, segmentPath, strokeDual } from '@/core/workspace/draw.ts';
import type {
  AxisModeType,
  AxisSide,
  ChartAxis,
  Handle,
  Mode,
  Panel,
  Point,
  ToolKind,
  ViewerApi,
  Workspace,
} from '@/shared/types/index.ts';
import { formatNumber } from '@/shared/utils/tables.ts';
import { focusAxisTick } from './axis-tick-focus.ts';
import { type AxisKey, plotPos } from './chart-axis.ts';

export interface AxisEditor {
  /** Where the tool keeps a panel's axes. */
  axisOf: (panel: Panel, key: AxisKey) => ChartAxis;
  /** Hotkey ids of the Add x / y ticks buttons (settings.ts HOTKEY_ACTIONS). */
  hotkeys: Record<AxisKey, string>;
  /** Scales the Axes card offers. */
  scales: ChartAxis['scale'][];
  toggleMode: (type: AxisModeType) => void;
  /** A page point moved onto the edge of `key`'s axis (no plot area: unchanged). */
  onEdge: (panel: Panel, key: AxisKey, p: Point) => Point;
  /** Page point at position t across the plot area on `key`'s axis edge. */
  edgePoint: (panel: Panel, key: AxisKey, t: number) => Point;
  draw: (ctx: CanvasRenderingContext2D, v: ViewerApi, panel: Panel) => void;
  /** Mode preview; true when it drew (an axis mode). */
  preview: (ctx: CanvasRenderingContext2D, v: ViewerApi, m: Mode, hover: Point) => boolean;
  /** A click in an axis mode; true when handled. */
  click: (mode: Mode | null, p: Point) => boolean;
  hit: (panel: Panel, p: Point, tol: number) => Handle | null;
  /** Drags an axisTick handle; true when it was one. */
  drag: (handle: Handle, p: Point) => boolean;
}

const editors = new Map<ToolKind, AxisEditor>();

/** The active tool's axis editor, for the shared Axes card; null for tools without axes. */
export function axisEditorFor(tool: ToolKind): AxisEditor | null {
  return editors.get(tool) ?? null;
}

/** Registers an editor by hand (card tests); null takes it out. */
export function setAxisEditor(tool: ToolKind, editor: AxisEditor | null) {
  if (editor) editors.set(tool, editor);
  else editors.delete(tool);
}

// Where a tick's value label goes: outside the plot area, beside its edge.
const LABEL_WHERE: Record<AxisSide, 'below' | 'above' | 'left' | 'right'> = {
  bottom: 'below',
  top: 'above',
  left: 'left',
  right: 'right',
};

export function createAxisEditor(
  ws: Workspace,
  opts: {
    tool: ToolKind;
    axisOf: AxisEditor['axisOf'];
    hotkeys: AxisEditor['hotkeys'];
    scales: AxisEditor['scales'];
  },
): AxisEditor {
  const { app } = ws;
  const { axisOf } = opts;
  const color = (key: AxisKey) => ws.color(key === 'x' ? 'axisX' : 'axisY') as string;
  const side = (panel: Panel, key: AxisKey) => axisOf(panel, key).side;
  const edgePoint = (panel: Panel, key: AxisKey, t: number) => sideEdgePoint(panel.grid.corners!, side(panel, key), t);
  const onEdge = (panel: Panel, key: AxisKey, p: Point) =>
    panel.grid.corners ? edgePoint(panel, key, plotPos(panel.grid.corners, key, p)) : p;

  function label(ctx: CanvasRenderingContext2D, s: Point, text: string, c: string, where: string) {
    const w = ctx.measureText(text).width;
    const x = where === 'left' ? s.x - w - 8 : where === 'right' ? s.x + 8 : s.x - w / 2;
    const y = where === 'below' ? s.y + 18 : where === 'above' ? s.y - 8 : s.y + 5;
    outlinedText(ctx, text, x, y, c);
  }

  function draw(ctx: CanvasRenderingContext2D, v: ViewerApi, panel: Panel) {
    ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
    ctx.textBaseline = 'bottom';
    for (const key of ['x', 'y'] as const) {
      const axis = axisOf(panel, key);
      for (const k of axis.ticks) {
        const q = onEdge(panel, key, k);
        drawHandle(ctx, v, q, color(key), 'circle');
        if (Number.isFinite(k.value))
          label(ctx, v.toScreen(q), formatNumber(k.value), color(key), LABEL_WHERE[axis.side]);
      }
      // A break: a short double slash across the edge at each end of the gap.
      if (!panel.grid.corners) continue;
      for (const b of axis.breaks)
        for (const t of [b.t0, b.t1]) {
          const q = v.toScreen(edgePoint(panel, key, t));
          const d = key === 'x' ? { x: 4, y: -7 } : { x: 7, y: -4 };
          ctx.beginPath();
          ctx.moveTo(q.x - d.x, q.y - d.y);
          ctx.lineTo(q.x + d.x, q.y + d.y);
          strokeDual(ctx, color(key), 2);
        }
    }
  }

  function preview(ctx: CanvasRenderingContext2D, v: ViewerApi, m: Mode, hover: Point) {
    if (m.type !== 'xtick' && m.type !== 'ytick') return false;
    const panel = ws.activePanel();
    const c = panel.grid.corners;
    if (!c) return true;
    // The line through the plot at the pointer's axis position, and where the tick will go on the edge.
    const key = m.type[0] as AxisKey;
    const q = onEdge(panel, key, hover);
    const t = plotPos(c, key, q);
    const [a, b] = key === 'x' ? [bilinear(c, t, 0), bilinear(c, t, 1)] : [bilinear(c, 0, t), bilinear(c, 1, t)];
    segmentPath(ctx, v, a, b);
    strokeDual(ctx, color(key), 1.5, [6, 4]);
    drawHandle(ctx, v, q, color(key), 'circle');
    return true;
  }

  function click(mode: Mode | null, p: Point) {
    if (mode?.type !== 'xtick' && mode?.type !== 'ytick') return false;
    const key = mode.type[0] as AxisKey;
    const panel = ws.activePanel();
    const tick = createAxisTick(onEdge(panel, key, p));
    ws.commit((pn) => axisOf(pn, key).ticks.push(tick));
    focusAxisTick(key, tick.id);
    return true;
  }

  function hit(panel: Panel, p: Point, tol: number): Handle | null {
    for (const key of ['x', 'y'] as const) {
      for (const k of axisOf(panel, key).ticks) {
        const q = onEdge(panel, key, k);
        if (Math.hypot(q.x - p.x, q.y - p.y) <= tol) return { kind: 'axisTick', key, id: k.id };
      }
    }
    return null;
  }

  function drag(handle: Handle, p: Point) {
    if (handle.kind !== 'axisTick') return false;
    const panel = ws.activePanel();
    const k = axisOf(panel, handle.key).ticks.find((x) => x.id === handle.id);
    if (k) Object.assign(k, onEdge(panel, handle.key, p));
    ws.changed({ light: true });
    return true;
  }

  // Axis ticks need the plot area: their position is measured along it. Ticks are added until Done, like
  // colorbar ticks.
  function toggleMode(type: AxisModeType) {
    if (app.mode?.type === type) return ws.setMode(null);
    if (!ws.activePanel().grid.corners) {
      ws.toast('Place the plot area first.', true);
      return;
    }
    ws.setMode(type);
    app.mode!.done = true;
    ws.updateModebar();
  }
  for (const key of ['x', 'y'] as const)
    ws.addHotkey(opts.hotkeys[key], () => toggleMode(`${key}tick`), { tool: opts.tool });

  const editor: AxisEditor = {
    axisOf,
    hotkeys: opts.hotkeys,
    scales: opts.scales,
    toggleMode,
    onEdge,
    edgePoint,
    draw,
    preview,
    click,
    hit,
    drag,
  };
  editors.set(opts.tool, editor);
  return editor;
}

/** The mode-bar texts of the axis modes (ToolHooks.modeTexts). */
export const AXIS_MODE_TEXTS = {
  // The mode bar's button reads Cancel until the first tick, then Done, so the texts name neither.
  xtick: ['Click a labelled tick on the x axis, then type its value. Repeat for each tick.'],
  ytick: ['Click a labelled tick on the y axis, then type its value. Repeat for each tick.'],
};
