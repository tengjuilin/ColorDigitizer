// Tools of "agent decision" mode for the Plot and Polar agents (prompts, schemas and questions in
// decide/chart.ts). The decision model (Jev) answers boxes: where a chart is, its plot area, a legend swatch,
// each bar or cap the LLM describes, a pie. The app turns them into exact geometry: axis lines, tick marks and
// tick-label boxes (core/chart/axis-find.ts), points snapped onto bar ends and markers (snapChartPoint, through
// the add_points action), the pie's circle (fitPieCircle) and its slices (detectWedges).
//
//   createChartDecisionTools(tool, ws, api, deps) → {handles(name), call(name, args), prefetch(calls)}

import { axisMisfit } from '../core/axis.ts';
import { axisTicks, findAxisLines, findAxisTickLabels } from '../core/chart/axis-find.ts';
import { sampleRgb } from '../core/polar/circle.ts';
import { setSeriesColor } from '../extract/plot/plot-edit.ts';
import { axisDir, axisValue } from '../extract/plot/plot-model.ts';
import type {
  ActionArgs,
  AxisSide,
  Box,
  DecisionImagePart,
  DecisionQuestion,
  DecisionTools,
  FigExtractApi,
  Panel,
  PixelImage,
  Point,
  Rgb,
  ToolCallResult,
  Workspace,
} from '../types/index.ts';
import { swatchColor } from './chart-api.ts';
import { checkChart } from './chart-check.ts';
import {
  chartQuestions,
  PLOT_DECISION_TOOLS,
  POLAR_DECISION_TOOLS,
  validateChartDecisionTool,
} from './decide/chart.ts';
import { boxToPage, growBox, union } from './decide/geometry.ts';
import { boxText, clipBox, VIEW } from './decide/views.ts';
import type { DecisionDeps } from './profiles.ts';
import { round } from './round.ts';

const { jev: JEV } = VIEW;
const imagePart = (url: string): DecisionImagePart => ({ type: 'image_url', image_url: { url } });
const centerOf = (b: Box): Point => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
const horizontal = (side: AxisSide) => side === 'bottom' || side === 'top';
// Jev takes at most this many questions per request; more go in parallel requests.
const PER_REQUEST = 8;
const MARK_COLOR = '#1565ff';

/** A numbered tick: where its mark meets the axis line (page px, chart convention) and its label's box. */
interface TickMark {
  label: string;
  side: AxisSide;
  at: Point;
  box: Box | null;
}

/** What locate_chart found for a panel: its boxes and numbered ticks. */
interface ChartFind {
  chart: Box;
  area: Box | null;
  ticks: TickMark[];
}

export function createChartDecisionTools(
  tool: 'plot' | 'polar',
  ws: Workspace,
  api: FigExtractApi,
  { renderView, decide, model, usage, signal }: DecisionDeps,
): DecisionTools {
  const { app } = ws;
  const finds = new Map<string, ChartFind>();
  const specs = tool === 'plot' ? PLOT_DECISION_TOOLS : POLAR_DECISION_TOOLS;

  const page = () => app.pages.get(ws.currentPage())!;
  const img = () => page().imageData as unknown as PixelImage;
  const size = () => ({ W: page().canvas.width, H: page().canvas.height });
  const clip = (b: Box) => clipBox(b, size().W, size().H);
  const grow = (b: Box, f: number, px: number) => growBox(b, f, px, size().W, size().H);

  async function ask(state: DecisionImagePart[], questions: Record<string, DecisionQuestion>) {
    const res = await decide({ model, state, questions }, { signal });
    usage.decisions++;
    usage.decisionCost += res.usage?.cost || 0;
    return res.answers;
  }
  async function askRegion(
    region: Box | null,
    questions: Record<string, DecisionQuestion>,
    maxSide: number = JEV.cropSide,
  ) {
    const view = await renderView({ region, rulers: false, maxSide, minSide: JEV.minSide, zoom: false });
    return { answers: await ask([imagePart(view.dataUrl)], questions), frame: view.frame! };
  }
  async function act(name: string, args: ActionArgs) {
    const r = await api.run(name, args, { state: false });
    if (!r.ok) throw new Error(r.error);
    return r.result as Record<string, unknown>;
  }
  async function takePanel(panelId?: string) {
    if (panelId) await act('select_panel', { panelId });
    const panel = ws.activePanel();
    if (panel.tool !== tool) throw new Error(`Panel ${panel.id} is not a ${tool === 'plot' ? 'Plot' : 'Polar'} panel.`);
    return panel;
  }
  const started = (p: Panel) =>
    tool === 'plot'
      ? p.plot.series.length + p.plot.points.length + p.plot.value.points.length + p.plot.x.points.length > 0
      : !!p.polar.center;
  // The panel to fill: the one named, the active one while it is empty and on this page, or a new one.
  async function targetPanel(name: string, panelId?: string) {
    if (panelId) await act('select_panel', { panelId });
    else {
      const active = ws.activePanel();
      if (!active || active.tool !== tool || active.page !== ws.currentPage() || started(active))
        await act('add_panel', { name, tool });
    }
    const panel = ws.activePanel();
    if (panel.name !== name) await act('rename_panel', { panelId: panel.id, name });
    return panel;
  }

  // ------------------------------------------------------------ locating (prefetched per turn)

  // Jev's two boxes for a chart: on the page, then on a crop around it. They read only the page image, so the
  // locate calls of one turn ask them all at once.
  const pending = new Map<string, Promise<{ present?: number; rough: Box; tight: Box }>>();
  const keyOf = (d: string) => `${ws.currentPage()}\u0000${d}`;
  const what = (name: string) =>
    name === 'locate_pie' ? 'pie or donut chart' : name === 'locate_polar_plot' ? 'polar plot' : 'chart';
  function jevBoxes(toolName: string, description: string) {
    const { W, H } = size();
    return (async () => {
      const found = await askRegion(null, chartQuestions.find(what(toolName), description), JEV.pageSide);
      if (!found.answers.chart?.box) throw new Error('The decision model did not box the chart.');
      const rough = boxToPage(found.answers.chart.box, found.frame);
      const q = toolName === 'locate_pie' ? chartQuestions.pie() : chartQuestions.plotArea();
      const crop = await askRegion(growBox(rough, 0.2, 20, W, H), q);
      const a = crop.answers.pie?.box ?? crop.answers.area?.box;
      return {
        present: found.answers.present?.noul as number | undefined,
        rough,
        tight: a ? boxToPage(a, crop.frame) : rough,
      };
    })();
  }
  const LOCATES = ['locate_chart', 'locate_pie', 'locate_polar_plot'];
  function prefetch(calls: { name: string; args: ActionArgs | null }[]) {
    pending.clear();
    if (calls.some((c) => c.name === 'go_to_page' || c.name === 'select_panel')) return;
    const locates = calls.filter(
      (c) => LOCATES.includes(c.name) && c.args && !c.args.box && typeof c.args.description === 'string',
    );
    if (locates.length < 2) return;
    for (const c of locates) {
      const d = c.args!.description as string;
      if (pending.has(keyOf(d))) continue;
      const p = jevBoxes(c.name, d);
      p.catch(() => {});
      pending.set(keyOf(d), p);
    }
  }
  async function locate(toolName: string, description: string, box: Box | undefined, notes: string[]) {
    if (box) return { rough: clip(box), tight: clip(box) };
    const p = pending.get(keyOf(description));
    pending.delete(keyOf(description));
    const r = await (p || jevBoxes(toolName, description));
    if (Number.isFinite(r.present) && r.present! < 0.5)
      notes.push(
        `The decision model doubts this chart matches the description (${round(r.present!, 1)}): check the image.`,
      );
    return r;
  }

  // ------------------------------------------------------------ plot

  // The image of a chart for the LLM: its boxes and numbered tick labels.
  async function chartImage(find: ChartFind, overlay: 'none' | 'calibration' | 'reconstruction' = 'none') {
    const boxes = find.ticks.map((t) => t.box ?? { x0: t.at.x - 3, y0: t.at.y - 3, x1: t.at.x + 3, y1: t.at.y + 3 });
    const region = grow(union([find.chart, ...boxes]), 0.06, 16);
    return renderView({
      region,
      overlay,
      maxSide: VIEW.maxSide.panel,
      marks: overlay === 'none' ? find.ticks.map((t, i) => ({ box: boxes[i], label: t.label, color: MARK_COLOR })) : [],
    });
  }

  async function locateChart(args: { name: string; description: string; kind: string; panelId?: string; box?: Box }) {
    const notes: string[] = [];
    const { rough, tight } = await locate('locate_chart', args.description, args.box, notes);
    const panel = await targetPanel(args.name, args.panelId);
    await act('set_plot_kind', { panelId: panel.id, kind: args.kind });
    await new Promise((r) => setTimeout(r, 0));
    const lines = findAxisLines(img(), tight);
    const ticks: TickMark[] = [];
    const found: string[] = [];
    for (const side of ['left', 'bottom', 'right', 'top'] as AxisSide[]) {
      const line = lines[side];
      if (!line) continue;
      const { marks } = axisTicks(img(), line);
      const labelled = findAxisTickLabels(img(), line, marks);
      const prefix = horizontal(side) ? 'x' : 'y';
      const own = ticks.filter((t) => t.label[0] === prefix).length;
      labelled.forEach((t, i) => {
        ticks.push({ label: `${prefix}${own + i + 1}`, side, at: t.pos, box: t.box });
      });
      found.push(`${side} axis (${labelled.length} numbered tick${labelled.length === 1 ? '' : 's'})`);
    }
    const find: ChartFind = { chart: union([rough, tight]), area: tight, ticks };
    finds.set(panel.id, find);
    const head = `Panel ${panel.id} "${panel.name}" (${args.kind}): plot area ${boxText(tight)}.`;
    const axes = found.length
      ? `Axis lines: ${found.join(', ')}. Read the printed value at each numbered tick you need and call set_axis_ticks (labels like "y1").`
      : 'No axis lines found: read two tick positions off a zoomed view_page and use set_plot_axis instead.';
    return { ok: true, result: [head, axes, ...notes].join(' '), image: await chartImage(find) };
  }

  async function setAxisTicks(args: {
    panelId?: string;
    axis: 'value' | 'x' | 'y';
    ticks: { label: string; value: number }[];
    scale?: 'linear' | 'log10';
  }) {
    const panel = await takePanel(args.panelId);
    const find = finds.get(panel.id);
    if (!find) throw new Error('locate_chart this panel first.');
    const picked = args.ticks.map((t) => {
      const m = find.ticks.find((x) => x.label.toLowerCase() === t.label.trim().toLowerCase());
      if (!m) throw new Error(`No numbered tick "${t.label}". Numbers: ${find.ticks.map((x) => x.label).join(', ')}.`);
      return { m, value: t.value };
    });
    const sides = new Set(picked.map((p) => horizontal(p.m.side)));
    if (sides.size > 1) throw new Error('Give ticks of one axis per call (all x… or all y…).');
    if (args.axis === 'x' && !horizontal(picked[0].m.side)) throw new Error('The x axis takes x… ticks.');
    if (args.axis === 'y' && horizontal(picked[0].m.side)) throw new Error('The y axis takes y… ticks.');
    await act('set_plot_axis', {
      panelId: panel.id,
      axis: args.axis,
      ticks: picked.map((p) => ({ at: p.m.at, value: p.value })),
      ...(args.scale ? { scale: args.scale } : {}),
      snap: false,
    });
    const along = horizontal(picked[0].m.side) ? 'x' : 'y';
    const scale = args.scale ?? panel.plot[args.axis].scale;
    const misfit = axisMisfit({ scale, ticks: picked.map((p) => ({ pos: p.m.at[along], value: p.value })) });
    const range = Math.max(...picked.map((p) => p.value)) - Math.min(...picked.map((p) => p.value));
    const bad = misfit && range > 0 && misfit.miss > 0.01 * range;
    const text = bad
      ? `Calibrated, but tick ${picked[misfit!.index].m.label} (${picked[misfit!.index].value}) is ${round(misfit!.miss, 4)} off the line through the others: a misread value, a wrong label number, or scale ${scale === 'linear' ? 'log10' : 'linear'}?`
      : `The ${args.axis} axis is calibrated from ${picked.length} ticks (${scale}).`;
    return { ok: true, result: text, image: await chartImage(find, 'calibration') };
  }

  async function addLegendGroup(args: { panelId?: string; name: string; swatch?: boolean }) {
    const panel = await takePanel(args.panelId);
    const find = finds.get(panel.id);
    let color: number[] | null = null;
    let note = '';
    if (args.swatch !== false && find) {
      const { answers, frame } = await askRegion(grow(find.chart, 0.6, 40), chartQuestions.swatch(args.name));
      const present = answers.present?.noul as number | undefined;
      if (answers.swatch?.box && !(Number.isFinite(present) && present! < 0.3)) {
        const b = boxToPage(answers.swatch.box, frame);
        const r = Math.max(1, Math.min(6, Math.round(Math.min(b.x1 - b.x0, b.y1 - b.y0) / 3)));
        color = swatchColor(img(), centerOf(b), r);
        note = ` Swatch at ${boxText(b)}, color rgb(${color.join(', ')}).`;
      } else note = ' No legend swatch found; the group has no color (snapping uses the element under each point).';
    }
    const r = await act('add_series', { panelId: panel.id, name: args.name, ...(color ? { color } : {}) });
    return { ok: true, result: `Legend group "${args.name}": seriesId ${r.seriesId}.${note}` };
  }

  // The fill color of an element from Jev's box: the middle of a box that holds the whole element, else (a thin
  // box around an edge, such as a box plot's quartile) the more colored side of it. Null for white (hollow).
  function fillOf(b: Box, dir: 'x' | 'y'): Rgb | null {
    const im = img();
    const along = dir === 'y' ? b.y1 - b.y0 : b.x1 - b.x0;
    const across = dir === 'y' ? b.x1 - b.x0 : b.y1 - b.y0;
    const c = centerOf(b);
    const window = (p: Point, ra: number, rv: number) => {
      const px: Rgb[] = [];
      for (let i = -ra; i <= ra; i++)
        for (let j = -rv; j <= rv; j++)
          px.push(sampleRgb(im, dir === 'y' ? p.x + i : p.x + j, dir === 'y' ? p.y + j : p.y + i) as Rgb);
      const med = (ch: number) => px.map((q) => q[ch]).sort((u, v) => u - v)[px.length >> 1];
      return [med(0), med(1), med(2)].map(Math.round) as Rgb;
    };
    const ra = Math.max(1, Math.round(across * 0.15));
    const fromWhite = (q: Rgb) => 765 - q[0] - q[1] - q[2];
    let col: Rgb;
    if (along >= 8 && along >= 0.25 * across) col = window(c, ra, Math.max(1, Math.round(along * 0.15)));
    else {
      const off = along / 2 + 4;
      const sides = [-1, 1].map((k) =>
        window(dir === 'y' ? { x: c.x, y: c.y + k * off } : { x: c.x + k * off, y: c.y }, ra, 1),
      );
      col = fromWhite(sides[0]) >= fromWhite(sides[1]) ? sides[0] : sides[1];
    }
    // Near-white, or black (an outline or text), is not a fill.
    return fromWhite(col) < 60 || col[0] + col[1] + col[2] < 90 ? null : col;
  }
  function commonColor(cols: (Rgb | null)[]): Rgb | null {
    const got = cols.filter((c): c is Rgb => !!c);
    if (got.length < Math.max(1, cols.length / 2)) return null;
    const med = (ch: number) => got.map((q) => q[ch]).sort((u, v) => u - v)[got.length >> 1];
    const m: Rgb = [med(0), med(1), med(2)];
    const near = got.filter((q) => Math.abs(q[0] - m[0]) + Math.abs(q[1] - m[1]) + Math.abs(q[2] - m[2]) < 45);
    return near.length >= 0.6 * got.length ? m : null;
  }

  // A bar's value end from Jev's box of the whole bar: its middle across, at the edge away from the baseline.
  function roughEnd(panel: Panel, b: Box, role: string): Point {
    const c = centerOf(b);
    const dir = axisDir(panel.plot.value) ?? 'y';
    // A median line: beside the middle, where a mean marker may sit.
    if (role === 'line')
      return dir === 'y' ? { x: c.x + (b.x1 - b.x0) / 4, y: c.y } : { x: c.x, y: c.y + (b.y1 - b.y0) / 4 };
    if (role !== 'bar-end') return c;
    // A thin box is already at the end (a quartile edge).
    const along = dir === 'y' ? b.y1 - b.y0 : b.x1 - b.x0;
    if (along < 0.25 * (dir === 'y' ? b.x1 - b.x0 : b.y1 - b.y0)) return c;
    const V = axisValue(panel.plot, 'value');
    if (dir === 'y') {
      // Up is larger unless the axis says otherwise; a bar below zero ends at its bottom.
      const up = V ? V({ x: c.x, y: b.y0 }) > V({ x: c.x, y: b.y1 }) : true;
      const below = V ? V({ x: c.x, y: b.y1 }) < 0 && V({ x: c.x, y: b.y0 }) <= 0 : false;
      return { x: c.x, y: up !== below ? b.y0 : b.y1 };
    }
    const right = V ? V({ x: b.x1, y: c.y }) > V({ x: b.x0, y: c.y }) : true;
    const left = V ? V({ x: b.x0, y: c.y }) < 0 && V({ x: b.x1, y: c.y }) <= 0 : false;
    return { x: right !== left ? b.x1 : b.x0, y: c.y };
  }

  async function locatePoints(args: { panelId?: string; seriesId: string; role: string; items: string[] }) {
    const panel = await takePanel(args.panelId);
    const find = finds.get(panel.id);
    if (!find) throw new Error('locate_chart this panel first.');
    if (!panel.plot.series.some((s) => s.id === args.seriesId)) throw new Error(`No series "${args.seriesId}".`);
    const region = grow(find.area ?? find.chart, 0.06, 12);
    const view = await renderView({ region, rulers: false, maxSide: JEV.cropSide, minSide: JEV.minSide, zoom: false });
    const chunks: string[][] = [];
    for (let i = 0; i < args.items.length; i += PER_REQUEST) chunks.push(args.items.slice(i, i + PER_REQUEST));
    const answers = await Promise.all(
      chunks.map((chunk, k) =>
        ask(
          [imagePart(view.dataUrl)],
          Object.fromEntries(chunk.map((d, i) => [`e${k * PER_REQUEST + i}`, chartQuestions.element(d)])),
        ),
      ),
    );
    const all = Object.assign({}, ...answers) as Record<
      string,
      { box?: { left: number; top: number; right: number; bottom: number } }
    >;
    const points: Point[] = [];
    const boxes: Box[] = [];
    const missed: string[] = [];
    args.items.forEach((d, i) => {
      const box = all[`e${i}`]?.box;
      if (!box) missed.push(`"${d}"`);
      else {
        const b = boxToPage(box, view.frame!);
        boxes.push(b);
        points.push(roughEnd(panel, b, args.role));
      }
    });
    if (!points.length) throw new Error('The decision model boxed none of the elements; describe them differently.');
    // Bars snap to their fill: a group without a legend color takes the one its elements share.
    const series = panel.plot.series.find((s) => s.id === args.seriesId)!;
    if (args.role === 'bar-end' && !series.rgb) {
      const dir = axisDir(panel.plot.value) ?? 'y';
      const rgb = commonColor(boxes.map((b) => fillOf(b, dir)));
      if (rgb) ws.commit((p) => setSeriesColor(p.plot, args.seriesId, rgb));
    }
    const r = (await act('add_points', { panelId: panel.id, seriesId: args.seriesId, points, role: args.role })) as {
      points: { value?: number | null; snappedBy: number | null }[];
      note: string;
    };
    const vals = r.points.map((p, i) => `${i + 1}: ${p.value ?? '?'}${p.snappedBy === null ? ' (not snapped)' : ''}`);
    const text = [
      `Added ${r.points.length} point(s): ${vals.join(', ')}.`,
      missed.length ? `Not found: ${missed.join(', ')}.` : '',
      r.note,
    ]
      .filter(Boolean)
      .join(' ');
    return { ok: true, result: text, image: await chartImage(find, 'reconstruction') };
  }

  // ------------------------------------------------------------ polar

  async function locatePie(args: { name: string; description: string; panelId?: string; box?: Box }) {
    const notes: string[] = [];
    const { tight } = await locate('locate_pie', args.description, args.box, notes);
    const panel = await targetPanel(args.name, args.panelId);
    await act('set_polar_kind', { panelId: panel.id, kind: 'pie' });
    const c = centerOf(tight);
    const edge = { x: tight.x1, y: c.y };
    const placed = (await act('set_polar_center', { panelId: panel.id, at: c, edge })) as {
      how: string;
      radius: number;
      hole: number;
    };
    if (placed.how === 'clicks') notes.push('No clean circle through the box edge: check the circle on the image.');
    await new Promise((r) => setTimeout(r, 0));
    let listing = '';
    try {
      const det = (await act('detect_slices', { panelId: panel.id })) as {
        slices: { index: number; percent: number; color: number[] }[];
      };
      listing = det.slices.map((s) => `${s.index}: ${s.percent}% rgb(${s.color.join(', ')})`).join('; ');
    } catch (err) {
      notes.push((err as Error).message);
    }
    finds.set(panel.id, { chart: tight, area: tight, ticks: [] });
    const region = grow(tight, 0.45, 20);
    const image = await renderView({ region, overlay: 'calibration', maxSide: VIEW.maxSide.panel });
    return {
      ok: true,
      result: [
        `Panel ${panel.id} "${panel.name}": circle radius ${placed.radius} px, hole ${placed.hole} px (${placed.how}).`,
        listing ? `Slices from 12 o'clock clockwise: ${listing}.` : '',
        ...notes,
      ]
        .filter(Boolean)
        .join(' '),
      image,
    };
  }

  async function locatePolarPlot(args: { name: string; description: string; panelId?: string; box?: Box }) {
    const notes: string[] = [];
    const { tight } = await locate('locate_polar_plot', args.description, args.box, notes);
    const panel = await targetPanel(args.name, args.panelId);
    await act('set_polar_kind', { panelId: panel.id, kind: 'polar-scatter' });
    const c = centerOf(tight);
    const radius = Math.min(tight.x1 - tight.x0, tight.y1 - tight.y0) / 2;
    await act('set_polar_circle', { panelId: panel.id, center: c, radius });
    finds.set(panel.id, { chart: tight, area: tight, ticks: [] });
    const image = await renderView({
      region: grow(tight, 0.2, 20),
      overlay: 'calibration',
      maxSide: VIEW.maxSide.panel,
    });
    return {
      ok: true,
      result: [
        `Panel ${panel.id} "${panel.name}": center (${round(c.x, 1)}, ${round(c.y, 1)}), radius ${round(radius, 1)} px.`,
        ...notes,
      ].join(' '),
      image,
    };
  }

  // ------------------------------------------------------------ both

  async function checkPanel(args: { panelId?: string }) {
    const panel = await takePanel(args.panelId);
    const c = checkChart(panel);
    const find = finds.get(panel.id);
    const text = c.ok
      ? `OK.${c.notes.length ? ` Notes: ${c.notes.join(' ')}` : ''}`
      : `Problems: ${c.problems.join(' ')}${c.notes.length ? ` Notes: ${c.notes.join(' ')}` : ''}`;
    const image = find
      ? tool === 'plot'
        ? await chartImage(find, 'reconstruction')
        : await renderView({
            region: grow(find.chart, 0.45, 20),
            overlay: 'reconstruction',
            maxSide: VIEW.maxSide.panel,
          })
      : undefined;
    return { ok: true, result: text, ...(image ? { image } : {}) };
  }

  const handlers: Record<string, (a: never) => Promise<ToolCallResult>> = {
    locate_chart: locateChart,
    set_axis_ticks: setAxisTicks,
    add_legend_group: addLegendGroup,
    locate_points: locatePoints,
    locate_pie: locatePie,
    locate_polar_plot: locatePolarPlot,
    check_panel: checkPanel,
  };

  return {
    prefetch,
    handles: (name) => name in specs,
    async call(name, args) {
      if (args === null) return { ok: false, error: 'Arguments are not valid JSON.' };
      const clean = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== null));
      const errs = validateChartDecisionTool(tool, name, clean);
      if (errs.length) return { ok: false, error: errs.join('; ') };
      try {
        return await (handlers[name] as (a: ActionArgs) => Promise<ToolCallResult>)(clean);
      } catch (err) {
        if (signal?.aborted) throw err;
        return { ok: false, error: (err as Error).message };
      }
    },
  };
}
