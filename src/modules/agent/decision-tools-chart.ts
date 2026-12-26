// Tools of "agent decision" mode for the Plot and Polar agents (prompts, schemas and questions in
// decide/chart.ts). The decision model (Jev) answers boxes: where a chart is, its plot area, a legend swatch,
// each bar or cap the LLM describes, a pie. The app turns them into exact geometry: axis lines, tick marks and
// tick-label boxes (core/imaging/chart/axis-find.ts), points snapped onto bar ends and markers (snapChartPoint, through
// the add_points action), the pie's circle (fitPieCircle) and its slices (detectWedges).
//
//   createChartDecisionTools(tool, ws, api, deps) → {handles(name), call(name, args), prefetch(calls)}

import { deltaE76, rgbToLab } from 'colormeris';
import { axisPosFn, misfitTicks } from '@/core/imaging/axis.ts';
import {
  axisTicks,
  findAxisFrames,
  findAxisLines,
  findAxisTickLabels,
  plotAreaOf,
} from '@/core/imaging/chart/axis-find.ts';
import { barColors, findBars, segmentBoxes } from '@/core/imaging/chart/bar-find.ts';
import { boxPlotPoints } from '@/core/imaging/chart/box-plot.ts';
import { findGridlines, labelRows, virtualAxis } from '@/core/imaging/chart/grid-ticks.ts';
import { findSwatches } from '@/core/imaging/chart/legend-find.ts';
import { snapChartPoint } from '@/core/imaging/chart/snap-point.ts';
import { pieApex } from '@/core/imaging/polar/apex.ts';
import { sampleRgb } from '@/core/imaging/polar/circle.ts';
import { setSeriesColor } from '@/modules/plot/plot-edit.ts';
import { axisDir, axisValue, plotAxisMisfit } from '@/modules/plot/plot-model.ts';
import { fitPieCircle } from '@/modules/polar/polar-edit.ts';
import type {
  ActionArgs,
  AxisSide,
  Box,
  ChartPointRole,
  ColorDigitizerApi,
  DecisionBox,
  DecisionImagePart,
  DecisionQuestion,
  DecisionTools,
  Panel,
  PixelImage,
  Point,
  Rgb,
  ToolCallResult,
  Workspace,
} from '@/shared/types/index.ts';
import { snapReach, swatchColor } from './chart-api.ts';
import { checkChart, TICK_NOTE } from './chart-check.ts';
import {
  chartQuestions,
  PLOT_DECISION_TOOLS,
  POLAR_DECISION_TOOLS,
  validateChartDecisionTool,
} from './decide/chart.ts';
import { area, boxToPage, growBox, union } from './decide/geometry.ts';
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

/** What locate_chart found for a panel: its boxes and numbered ticks, in pixels of the page at `scale`. */
interface ChartFind {
  scale: number;
  chart: Box;
  area: Box | null;
  ticks: TickMark[];
}

export function createChartDecisionTools(
  tool: 'plot' | 'polar',
  ws: Workspace,
  api: ColorDigitizerApi,
  { renderView, decide, model, usage, signal, stay = async () => {} }: DecisionDeps,
): DecisionTools {
  const { app } = ws;
  const finds = new Map<string, ChartFind>();
  // How many legend groups with a swatch each panel has had: the next one's place in the legend.
  const legendOrder = new Map<string, number>();
  const specs = tool === 'plot' ? PLOT_DECISION_TOOLS : POLAR_DECISION_TOOLS;

  const page = () => app.pages.get(ws.currentPage())!;
  const img = () => page().imageData as unknown as PixelImage;
  const size = () => ({ W: page().canvas.width, H: page().canvas.height });
  const clip = (b: Box) => clipBox(b, size().W, size().H);
  const grow = (b: Box, f: number, px: number) => growBox(b, f, px, size().W, size().H);

  // What was found for a panel on the page shown. A re-render moves it with the page, as it does the panels, so the
  // numbered labels the model has seen still name their ticks.
  function findOf(panel: Panel): ChartFind | undefined {
    const find = finds.get(panel.id);
    const { scale } = page();
    if (!find || find.scale === scale) return find;
    const k = scale / find.scale;
    const point = (p: Point) => ({ x: p.x * k, y: p.y * k });
    const box = (b: Box) => ({ x0: b.x0 * k, y0: b.y0 * k, x1: b.x1 * k, y1: b.y1 * k });
    const moved: ChartFind = {
      scale,
      chart: box(find.chart),
      area: find.area && box(find.area),
      ticks: find.ticks.map((t) => ({ ...t, at: point(t.at), box: t.box && box(t.box) })),
    };
    finds.set(panel.id, moved);
    return moved;
  }

  // A pause for the page; a page flip clicked meanwhile is undone (runner.ts, stay).
  const breathe = async () => {
    await new Promise((r) => setTimeout(r, 0));
    await stay();
  };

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
  // One tool call is one undo step, however many actions it takes: undoing a part of set_ticks left a half-changed
  // colorbar that still gave values.
  let step = {};
  function commit(fn: (p: Panel) => unknown) {
    app.undoStep = step;
    try {
      ws.commit(fn);
    } finally {
      app.undoStep = null;
    }
  }
  async function act(name: string, args: ActionArgs) {
    const r = await api.run(name, args, { state: false, step });
    if (!r.ok) throw new Error(r.error);
    return r.result as Record<string, unknown>;
  }
  async function takePanel(panelId?: string) {
    if (panelId) await act('select_panel', { panelId });
    const panel = ws.activePanel();
    if (panel.tool !== tool) throw new Error(`Panel ${panel.id} is not a ${tool === 'plot' ? 'Plot' : 'Polar'} panel.`);
    return panel;
  }
  // A panel a locate already took counts as started, though it has no axis points yet: two locates in one
  // turn filled the same panel.
  const started = (p: Panel) =>
    finds.has(p.id) ||
    (tool === 'plot'
      ? p.plot.series.length + p.plot.points.length + p.plot.value.points.length + p.plot.x.points.length > 0
      : !!p.polar.center);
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
  // (with the page's scale: boxes read before a re-render are asked again)
  const keyOf = (d: string) => `${ws.currentPage()}@${page().scale}\u0000${d}`;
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
  // The LLM's own box is for a redo, after the decision model found the wrong chart. Real Sonnet sent rough
  // boxes on the first locates of real bar-20 (the plot areas 40% too wide) and Jev was never asked: a box is
  // used only with panelId or for a chart that already has a panel of its name.
  const boxAllowed = (args: ActionArgs | null) =>
    !!args?.box &&
    (!!args.panelId || app.project.panels.some((p) => p.tool === tool && p.name === args.name && finds.has(p.id)));
  function prefetch(calls: { name: string; args: ActionArgs | null }[]) {
    pending.clear();
    if (calls.some((c) => c.name === 'go_to_page' || c.name === 'select_panel')) return;
    const locates = calls.filter(
      (c) => LOCATES.includes(c.name) && c.args && !boxAllowed(c.args) && typeof c.args.description === 'string',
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
  async function locate(toolName: string, args: { description: string; box?: Box }, notes: string[]) {
    const { description, box } = args;
    if (box && boxAllowed(args as unknown as ActionArgs)) return { rough: clip(box), tight: clip(box) };
    if (box) notes.push('The box was not used: the decision model locates a chart first; give a box only to redo it.');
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
    const ownBox = boxAllowed(args as unknown as ActionArgs);
    const located = await locate('locate_chart', args, notes);
    const rough = located.rough;
    let tight = located.tight;
    const panel = await targetPanel(args.name, args.panelId);
    await act('set_plot_kind', { panelId: panel.id, kind: args.kind });
    await breathe();
    let lines = findAxisLines(img(), tight);
    // Jev's plot-area box can be a fifth of the plot area or a random spot in it (real bar-6, bar-5), and its
    // page box only the left quarter of a chart filling the page (bar-5, 9, 14, 17). So the axes' Ls are also
    // searched over the whole page (lines at least 35% of the page box), and the one overlapping the page box
    // most (the longest of those) replaces an L from the area box that it holds and is a third larger than, that
    // mostly agrees with it, or stands in for none. A neighbouring panel's L overlaps the page box less (bar-20).
    const sized = (b: Box | null) => (b ? Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0) : 0);
    const meet = (a: Box, b: Box) => ({
      x0: Math.max(a.x0, b.x0),
      y0: Math.max(a.y0, b.y0),
      x1: Math.min(a.x1, b.x1),
      y1: Math.min(a.y1, b.y1),
    });
    const fromTight = plotAreaOf(lines);
    if (!ownBox) {
      await breathe();
      const [w, h] = [rough.x1 - rough.x0, rough.y1 - rough.y0];
      const frames = findAxisFrames(img(), { x0: 0, y0: 0, x1: size().W, y1: size().H }, { w: 0.35 * w, h: 0.35 * h });
      // The frame most inside Jev's box; Jev's box grown by half breaks ties (real bar-14 and bar-10: the box
      // held only the y-axis labels, left of the plot area), never outweighing it (real bar-20: three panels
      // side by side).
      const near = grow(rough, 0.5, 8);
      const score = (f: Box) => sized(meet(f, rough)) + 0.01 * sized(meet(f, near));
      const frame = frames.reduce<Box | null>((b, f) => (score(f) > (b ? score(b) : 0) ? f : b), null);
      const takes =
        frame && sized(meet(frame, near)) > 0
          ? fromTight
            ? (sized(meet(fromTight, frame)) >= 0.8 * sized(fromTight) && sized(frame) > 1.3 * sized(fromTight)) ||
              // or one that mostly agrees with it: the area box's lines can take in the neighbouring panel's
              // right spine as their left axis (real bar-20's middle panel).
              sized(meet(fromTight, frame)) >= 0.6 * (sized(fromTight) + sized(frame) - sized(meet(fromTight, frame)))
            : true
          : false;
      if (frame && takes) {
        lines = findAxisLines(img(), frame);
        tight = plotAreaOf(lines) ?? frame;
      } else if (!fromTight && sized(tight) < 0.3 * sized(rough)) tight = rough;
    }
    const ticks: TickMark[] = [];
    const found: string[] = [];
    const add = (side: AxisSide, labelled: { pos: Point; box: Box | null }[], how: string) => {
      const prefix = horizontal(side) ? 'x' : 'y';
      const own = ticks.filter((t) => t.label[0] === prefix).length;
      labelled.forEach((t, i) => {
        ticks.push({ label: `${prefix}${own + i + 1}`, side, at: t.pos, box: t.box });
      });
      found.push(`${side} ${how} (${labelled.length} numbered tick${labelled.length === 1 ? '' : 's'})`);
    };
    for (const side of ['left', 'bottom', 'right', 'top'] as AxisSide[]) {
      const line = lines[side];
      if (!line) continue;
      const { marks } = axisTicks(img(), line);
      let labelled = findAxisTickLabels(img(), line, marks);
      let how = 'axis';
      // An axis line without tick marks: its labels' middles are the ticks.
      if (labelled.length < 2 && (side === 'left' || side === 'bottom')) {
        const rows = labelRows(img(), line).map((pos) => ({ pos, major: true }));
        const byText = findAxisTickLabels(img(), line, rows);
        if (byText.length >= 2) [labelled, how] = [byText, 'axis, ticks at the label middles'];
      }
      add(side, labelled, how);
    }
    // No value axis line with ticks (spreadsheet charts): gridlines at the labelled values, on a virtual axis
    // at the plot area's edge.
    for (const side of ['left', 'bottom'] as AxisSide[]) {
      if (ticks.filter((t) => t.side === side).length >= 2) continue;
      const across = horizontal(side) ? 'x' : 'y';
      let grid = findGridlines(img(), tight, across);
      if (grid.length < 2) continue;
      const mid = (vs: number[]) => vs.sort((u, v) => u - v)[vs.length >> 1];
      // Lines that run to the search box's ends run on past a plot area box that was too short (real bar-4,
      // Jev's area box two thirds of the plot): the box grows along them by half, up to three times.
      let box = tight;
      for (let k = 0; k < 3; k++) {
        const [a0, a1] = across === 'y' ? [box.x0, box.x1] : [box.y0, box.y1];
        const len = a1 - a0;
        const lo = mid(grid.map((g) => g.from)) <= a0 - 0.1 * len + 2;
        const hi = mid(grid.map((g) => g.to)) >= a1 + 0.1 * len - 2;
        if (!lo && !hi) break;
        const [b0, b1] = [a0 - (lo ? 0.5 * len : 0), a1 + (hi ? 0.5 * len : 0)];
        box = clip(across === 'y' ? { ...box, x0: b0, x1: b1 } : { ...box, y0: b0, y1: b1 });
        const more = findGridlines(img(), box, across);
        if (more.length < 2) break;
        grid = more;
      }
      const [s0, s1] = [mid(grid.map((g) => g.from)), mid(grid.map((g) => g.to))];
      const edge = side === 'left' ? s0 : s1;
      const area = horizontal(side) ? { ...tight, y1: edge } : { ...tight, x0: edge };
      const line = virtualAxis(area, side);
      const labelled = findAxisTickLabels(
        img(),
        line,
        grid.map((g) => ({ pos: g.pos, major: true })),
      );
      if (labelled.length >= 2) {
        for (let i = ticks.length - 1; i >= 0; i--) if (ticks[i].side === side) ticks.splice(i, 1);
        const at = found.findIndex((f) => f.startsWith(`${side} `));
        if (at >= 0) found.splice(at, 1);
        add(side, labelled, 'gridlines');
        // The plot area runs along the gridlines.
        tight = across === 'y' ? { ...tight, x0: s0, x1: s1 } : { ...tight, y0: s0, y1: s1 };
      }
    }
    // No line and no gridlines (real bar-7: faint tick dashes, labels only): the label middles beside the plot
    // area's edge, where the other axis' line starts when there is one.
    for (const side of ['left', 'bottom'] as AxisSide[]) {
      if (ticks.filter((t) => t.side === side).length >= 2 || lines[side]) continue;
      const other = horizontal(side) ? (lines.left ?? lines.right) : (lines.bottom ?? lines.top);
      const area = { ...tight };
      if (side === 'left' && lines.bottom) area.x0 = lines.bottom.from;
      if (side === 'bottom' && other) area.y1 = other.to;
      // Labels a quarter past the area box's ends along the axis, within the chart's box grown by half: Jev's
      // area and chart boxes can both stop short of the top (real bar-7: 3 of 6 labels).
      if (side === 'left' && !other) {
        const g = 0.25 * (area.y1 - area.y0);
        const lim = clip(grow(rough, 0.5, 8));
        [area.y0, area.y1] = [Math.max(lim.y0, area.y0 - g), Math.min(lim.y1, area.y1 + g)];
      }
      const line = virtualAxis(area, side);
      const rows = labelRows(img(), line).map((pos) => ({ pos, major: true }));
      const labelled = findAxisTickLabels(img(), line, rows);
      if (labelled.length >= 2) {
        for (let i = ticks.length - 1; i >= 0; i--) if (ticks[i].side === side) ticks.splice(i, 1);
        add(side, labelled, 'labels only, ticks at their middles');
        // The plot area reaches the outermost labels.
        if (side === 'left') {
          const ys = labelled.map((t) => t.pos.y);
          tight = { ...tight, y0: Math.min(tight.y0, ...ys), y1: Math.max(tight.y1, ...ys) };
        }
      }
    }
    const find: ChartFind = { scale: page().scale, chart: union([rough, tight]), area: tight, ticks };
    finds.set(panel.id, find);
    legendOrder.delete(panel.id);
    const head = `Panel ${panel.id} "${panel.name}" (${args.kind}): plot area ${boxText(tight)}.`;
    const axes = found.length
      ? `Ticks from: ${found.join(', ')}. Read the printed value at each numbered tick you need and call set_axis_ticks (labels like "y1").`
      : 'No axis ticks found: read two tick positions off a zoomed view_page and use set_plot_axis instead.';
    return { ok: true, result: [head, axes, ...notes].join(' '), image: await chartImage(find) };
  }

  async function setAxisTicks(args: {
    panelId?: string;
    axis: 'value' | 'x' | 'y';
    ticks: { label: string; value: number }[];
    scale?: 'linear' | 'log10';
  }) {
    const panel = await takePanel(args.panelId);
    const find = findOf(panel);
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
    const plot = ws.activePanel().plot;
    const { scale } = plot[args.axis];
    const misfit = plotAxisMisfit(plot, args.axis);
    const text =
      misfit && misfit.miss > TICK_NOTE
        ? `Calibrated, but ${misfitTicks(misfit, (i) => `${picked[i].m.label} (${picked[i].value})`)} ${round(100 * misfit.miss, 1)}% of the range off the line through the others: a misread value, a wrong label number, or scale ${scale === 'linear' ? 'log10' : 'linear'}?`
        : `The ${args.axis} axis is calibrated from ${picked.length} ticks (${scale}).`;
    return { ok: true, result: text, image: await chartImage(find, 'calibration') };
  }

  async function addLegendGroup(args: { panelId?: string; name: string; swatch?: boolean }) {
    const panel = await takePanel(args.panelId);
    const find = findOf(panel);
    let color: number[] | null = null;
    let note = '';
    if (args.swatch !== false && find) {
      const { answers, frame } = await askRegion(grow(find.chart, 0.6, 40), chartQuestions.swatch(args.name));
      const present = answers.present?.noul as number | undefined;
      const b = answers.swatch?.box ? boxToPage(answers.swatch.box, frame) : null;
      // A box under 2 px across is the region's edge: the swatch lies outside the region asked about. One over
      // 8% of the chart's width or height is not a swatch (real bar-4: a box on a bar gave a group its color).
      const cw = find.chart.x1 - find.chart.x0;
      const ch = find.chart.y1 - find.chart.y0;
      const small = (q: Box) => Math.max(q.x1 - q.x0, q.y1 - q.y0) <= 0.08 * Math.max(cw, ch) + 4;
      // The swatches on the pixels: small solid patches of the bars' colors away from the bars. The one Jev's
      // box lands on, else (Jev's box on a bar or the page, real bar-4) the next one in legend order.
      const on = panel.plot.kind === 'bar' ? barsOn(panel, find) : null;
      const colors = on ? barColors(on.bars) : [];
      const swatches =
        on && colors.length >= 2
          ? findSwatches(
              img(),
              clip(grow(find.chart, 0.3, 20)),
              colors,
              on.bars.flatMap((bar) =>
                bar.segments.map((g) => segmentBoxes([{ ...bar, segments: [g] }], g.rgb, on.dir)[0]).filter(Boolean),
              ),
              Math.round(0.08 * Math.max(cw, ch) + 4),
            )
          : [];
      const order = legendOrder.get(panel.id) ?? 0;
      legendOrder.set(panel.id, order + 1);
      const hit =
        b &&
        swatches.find((w) => {
          const c = centerOf(b);
          const r = Math.max(4, w.box.x1 - w.box.x0, w.box.y1 - w.box.y0);
          return c.x >= w.box.x0 - r && c.x <= w.box.x1 + r && c.y >= w.box.y0 - r && c.y <= w.box.y1 + r;
        });
      const pick = hit || (swatches.length === colors.length ? swatches[order] : undefined);
      if (pick && !(Number.isFinite(present) && present! < 0.3)) {
        color = [...pick.rgb];
        note = ` Swatch at ${boxText(pick.box)}, color rgb(${color.join(', ')}).`;
      } else if (
        b &&
        Math.min(b.x1 - b.x0, b.y1 - b.y0) >= 2 &&
        small(b) &&
        !(Number.isFinite(present) && present! < 0.3)
      ) {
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
  // The color of a thin box that one fill covers (a stacked bar's thin segment, real bar-16), else null (a box
  // around an edge line).
  function thinFill(b: Box, dir: 'x' | 'y'): Rgb | null {
    const c = centerOf(b);
    const along = dir === 'y' ? b.y1 - b.y0 : b.x1 - b.x0;
    if (along < 4) return null;
    const at = (f: number) =>
      sampleRgb(img(), dir === 'y' ? c.x : c.x + f * along, dir === 'y' ? c.y + f * along : c.y) as Rgb;
    const [m, p0, p1] = [at(0), at(-0.3), at(0.3)];
    const same = (u: Rgb, w: Rgb) => Math.max(...u.map((v, k) => Math.abs(v - w[k]))) < 30;
    const sum = m[0] + m[1] + m[2];
    return same(m, p0) && same(m, p1) && 765 - sum >= 60 && sum >= 90 ? (m.map(Math.round) as Rgb) : null;
  }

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
    else if (thinFill(b, dir)) col = window(c, ra, Math.max(1, Math.round(along * 0.15)));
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
    // A thin box is already at the end (a quartile edge), unless one fill covers it (a stacked bar's thin
    // segment, real bar-16): its middle is as far from both ends.
    const along = dir === 'y' ? b.y1 - b.y0 : b.x1 - b.x0;
    if (along < 0.25 * (dir === 'y' ? b.x1 - b.x0 : b.y1 - b.y0) && !thinFill(b, dir)) return c;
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

  // Jev's box of each described element on a crop of the plot area, PER_REQUEST questions per request.
  async function askElements(find: ChartFind, items: string[]): Promise<(Box | null)[]> {
    const region = grow(find.area ?? find.chart, 0.06, 12);
    const view = await renderView({ region, rulers: false, maxSide: JEV.cropSide, minSide: JEV.minSide, zoom: false });
    const chunks: string[][] = [];
    for (let i = 0; i < items.length; i += PER_REQUEST) chunks.push(items.slice(i, i + PER_REQUEST));
    const answers = await Promise.all(
      chunks.map((chunk, k) =>
        ask(
          [imagePart(view.dataUrl)],
          Object.fromEntries(chunk.map((d, i) => [`e${k * PER_REQUEST + i}`, chartQuestions.element(d)])),
        ),
      ),
    );
    const all = Object.assign({}, ...answers) as Record<string, { box?: DecisionBox }>;
    return items.map((_, i) => {
      const box = all[`e${i}`]?.box;
      return box ? boxToPage(box, view.frame!) : null;
    });
  }

  const BOX_STATS = ['whisker low', 'q1', 'median', 'q3', 'whisker high'] as const;

  async function locateBoxes(args: { panelId?: string; name: string; items: string[] }) {
    const panel = await takePanel(args.panelId);
    const find = findOf(panel);
    if (!find) throw new Error('locate_chart this panel first.');
    const V = axisValue(panel.plot, 'value');
    if (!V) throw new Error('Calibrate the value axis first (set_axis_ticks).');
    const dir = axisDir(panel.plot.value) ?? 'y';
    const found = await askElements(find, args.items);
    // Real Jev boxes some boxes at the wrong category or over several (fixtures page-2 and box-hollow: boxes from
    // near the left edge to the right box). Across, such a box moves onto its category tick (plus the offset the
    // good boxes have from theirs: grouped boxes), and keeps its extent along the value axis.
    const across = (b: Box) => (dir === 'y' ? [b.x0, b.x1] : [b.y0, b.y1]);
    const mid = (b: Box) => (across(b)[0] + across(b)[1]) / 2;
    const catTicks = find.ticks
      .filter((t) => (dir === 'y' ? horizontal(t.side) : !horizontal(t.side)))
      .map((t) => (dir === 'y' ? t.at.x : t.at.y))
      .sort((p, q) => p - q);
    const steps = catTicks.slice(1).map((t, i) => t - catTicks[i]);
    const step = [...steps].sort((p, q) => p - q)[steps.length >> 1] ?? 0;
    const medianOf = (v: number[]) => [...v].sort((p, q) => p - q)[v.length >> 1];
    const moveTo = (i: number, c: number, half: number) => {
      const b = found[i]!;
      found[i] = dir === 'y' ? { ...b, x0: c - half, x1: c + half } : { ...b, y0: c - half, y1: c + half };
    };
    if (step > 0) {
      const wide = (b: Box) => across(b)[1] - across(b)[0] > step;
      if (found.length === catTicks.length) {
        // One item per category, in axis order (the prompt asks for it): item i is at tick i.
        const good = found.flatMap((b, i) => (b && !wide(b) && Math.abs(mid(b) - catTicks[i]) < step / 2 ? [i] : []));
        if (good.length) {
          const offset = medianOf(good.map((i) => mid(found[i]!) - catTicks[i]));
          const half = medianOf(good.map((i) => across(found[i]!)[1] - across(found[i]!)[0])) / 2;
          for (const [i, b] of found.entries()) if (b && !good.includes(i)) moveTo(i, catTicks[i] + offset, half);
        }
      } else {
        // Otherwise a box wider than one step takes the one tick inside it no narrower box stands on, the box
        // with the fewest such ticks first.
        const nearest = (c: number) => catTicks.reduce((b, t) => (Math.abs(t - c) < Math.abs(b - c) ? t : b));
        const narrow = found.filter((b): b is Box => !!b && !wide(b));
        const taken = new Set(narrow.map((b) => nearest(mid(b))));
        const half = (narrow.length ? medianOf(narrow.map((b) => across(b)[1] - across(b)[0])) : 0.7 * step) / 2;
        const todo = new Set(found.flatMap((b, i) => (b && wide(b) ? [i] : [])));
        const free = (i: number) =>
          catTicks.filter((t) => t > across(found[i]!)[0] && t < across(found[i]!)[1] && !taken.has(t));
        while (todo.size) {
          const i = [...todo].sort((p, q) => free(p).length - free(q).length)[0];
          todo.delete(i);
          const f = free(i);
          if (f.length !== 1) continue;
          taken.add(f[0]);
          moveTo(i, f[0], half);
        }
      }
    }
    const span: [number, number] | undefined = find.area
      ? dir === 'y'
        ? [find.area.y0, find.area.y1]
        : [find.area.x0, find.area.x1]
      : undefined;
    const ids: Record<string, string> = {};
    for (const stat of BOX_STATS) {
      const name = `${args.name} ${stat}`;
      const s = ws.activePanel().plot.series.find((x) => x.name === name);
      ids[stat] = s ? s.id : ((await act('add_series', { panelId: panel.id, name })) as { seriesId: string }).seriesId;
    }
    const snapOn = ws.settings.agent.snap !== false;
    const reach = snapReach(img());
    const snap = (p: Point, role: ChartPointRole, rgb: Rgb | null) =>
      snapOn ? (snapChartPoint(img(), p, { rgb, role, valueDir: dir, reach })?.point ?? null) : p;
    const per: Record<string, Point[]> = Object.fromEntries(BOX_STATS.map((k) => [k, []]));
    const missed: string[] = [];
    const rough: string[] = [];
    found.forEach((b, i) => {
      const r = b && boxPlotPoints(img(), b, dir, span);
      if (!r) {
        missed.push(`"${args.items[i]}"`);
        return;
      }
      const at = (p: Point, role: ChartPointRole, rgb: Rgb | null) => {
        const q = snap(p, role, rgb);
        if (!q) rough.push(`"${args.items[i]}"`);
        return q ?? p;
      };
      // Page order → value order: the end with the smaller value is the low whisker and q1.
      const ends = [at(r.ends[0], 'error-end', null), at(r.ends[1], 'error-end', null)].sort((p, q) => V(p) - V(q));
      const edges = [at(r.edges[0], 'bar-end', r.fill), at(r.edges[1], 'bar-end', r.fill)].sort((p, q) => V(p) - V(q));
      per['whisker low'].push(ends[0]);
      per['whisker high'].push(ends[1]);
      per.q1.push(edges[0]);
      per.q3.push(edges[1]);
      if (r.median) per.median.push(at(r.median, 'line', null));
    });
    if (!per.q1.length) throw new Error("No box found in the decision model's boxes; describe them differently.");
    const lines: string[] = [];
    for (const stat of BOX_STATS) {
      if (!per[stat].length) continue;
      const res = (await act('add_points', {
        panelId: panel.id,
        seriesId: ids[stat],
        points: per[stat],
        snap: false,
      })) as {
        points: { value?: number | null }[];
      };
      lines.push(`${stat}: ${res.points.map((p) => p.value ?? '?').join(', ')}`);
    }
    const text = [
      `Boxes of "${args.name}" (${per.q1.length}): ${lines.join('; ')}.`,
      missed.length ? `No box found for: ${missed.join(', ')}.` : '',
      rough.length ? `Some ends of ${[...new Set(rough)].join(', ')} found nothing to snap to.` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return { ok: true, result: text, image: await chartImage(find, 'reconstruction') };
  }

  // The bars of a series on the pixels (findBars): standing on value 0 when the plot area shows it (both ways),
  // else on the end with the smaller value. The series' color is the legend's when some bar has it, else the
  // first color (across); either one no other series has (real bar-21: a hatched swatch reads as the blue below). Null unless exactly
  // `count` segments have it.
  function barsOn(panel: Panel, find: ChartFind) {
    const axis = panel.plot.value;
    const dir = axisDir(axis);
    const area = find.area;
    if (!dir || !area) return null;
    const pos = axisPosFn({ scale: axis.scale, ticks: axis.points.map((k) => ({ pos: k[dir], value: k.value })) });
    const V = axisValue(panel.plot, 'value');
    if (!pos || !V) return null;
    const [v0, v1] = dir === 'y' ? [area.y0, area.y1] : [area.x0, area.x1];
    const zero = axis.scale === 'linear' ? pos(0) : Number.NaN;
    const margin = 0.02 * (v1 - v0);
    let base: number;
    let signs: (1 | -1)[];
    if (Number.isFinite(zero) && zero > v0 + margin && zero < v1 - margin) [base, signs] = [zero, [-1, 1]];
    else if (Number.isFinite(zero) && Math.abs(zero - v0) <= margin) [base, signs] = [zero, [1]];
    else if (Number.isFinite(zero) && Math.abs(zero - v1) <= margin) [base, signs] = [zero, [-1]];
    else {
      const mid = (a: number) =>
        dir === 'y' ? { x: (area.x0 + area.x1) / 2, y: a } : { x: a, y: (area.y0 + area.y1) / 2 };
      [base, signs] = V(mid(v0)) < V(mid(v1)) ? [v0, [1]] : [v1, [-1]];
    }
    // Room past the plot area's far end: a bar to the top of a clipped axis still ends at the page.
    return { bars: findBars(img(), area, dir, base, signs, 0.1 * (v1 - v0)), dir };
  }

  function pixelBars(panel: Panel, find: ChartFind, series: Panel['plot']['series'][number], count: number, tol = 18) {
    const on = barsOn(panel, find);
    if (!on) return null;
    const { bars, dir } = on;
    // (told apart finely in both passes: real bar-18's light green would merge into the light blue at ΔE 18)
    const colors = barColors(bars, 10);
    if (!colors.length) return null;
    const near = (a: Rgb, b: number[]) =>
      tol < 18
        ? deltaE76(rgbToLab(a), rgbToLab(b as Rgb)) < tol
        : Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) <= 45;
    // Each other group claims the bar color nearest its own (when near): real bar-18's light green is 39 from
    // the gray group's gray but nearer no other group's color.
    const dE = (a: number[], b: number[]) => deltaE76(rgbToLab(a as Rgb), rgbToLab(b as Rgb));
    const claimed = panel.plot.series
      .filter((s) => s.id !== series.id && s.rgb)
      .map((s) => colors.reduce((b, c) => (dE(c, s.rgb!) < dE(b, s.rgb!) ? c : b)))
      .filter((c, i, all) => all.indexOf(c) === i);
    const others = panel.plot.series.filter((s) => s.id !== series.id && s.rgb).map((s) => s.rgb!);
    const free = (c: Rgb) => !claimed.includes(c) && !others.some((o) => dE(c, o) < 5);
    const rgb =
      (series.rgb && colors.find((c) => near(c, series.rgb!) && free(c))) ||
      // (a color some bar stands on first: a bar's outline shade is a top segment, real bar-2)
      colors.find((c) => free(c) && bars.some((b) => near(b.segments[0].rgb, c))) ||
      colors.find(free);
    if (!rgb) return null;
    // Grouped bars: the bars whose base segment has the color, when as many as asked (real bar-2: a light gray
    // outline on a green bar's top reads as close to the light blue group).
    const base = bars.filter((b) => deltaE76(rgbToLab(b.segments[0].rgb), rgbToLab(rgb)) < tol);
    const all = segmentBoxes(bars, rgb, dir, tol);
    const boxes =
      all.length !== count && base.length === count
        ? segmentBoxes(
            base.map((b) => ({ ...b, segments: b.segments.slice(0, 1) })),
            rgb,
            dir,
            tol,
          )
        : all;
    // One group whose bars each have their own color (real bar-5): every bar's end segment.
    if (boxes.length !== count && panel.plot.series.length === 1 && bars.length === count) {
      const ends = bars.map(
        (b) => segmentBoxes([{ ...b, segments: b.segments.slice(-1) }], b.segments.at(-1)!.rgb, dir)[0],
      );
      return { boxes: ends, rgb: null };
    }
    // (with the finer tolerance only fills the bars stand on: real bar-12's dark strokes are colors too)
    if (boxes.length === count && (tol >= 18 || base.length === count)) return { boxes, rgb };
    // Stacked bars, one per category, where this group's segment is too thin to show on some (real bar-16: a
    // 1–2 px "High" blends into "Medium"): there it has zero height, on top of the earlier groups' segments.
    const at = panel.plot.series.findIndex((s) => s.id === series.id);
    if (bars.length === count && bars.some((b) => b.segments.length > 1) && at >= 0) {
      const like = (a: Rgb, b: Rgb) => deltaE76(rgbToLab(a), rgbToLab(b)) < tol;
      const below = panel.plot.series.slice(0, at).flatMap((s) => (s.rgb ? [s.rgb as Rgb] : []));
      const stacked = bars.map((bar) => {
        const own = bar.segments.find((g) => like(g.rgb, rgb));
        if (own) return segmentBoxes([{ ...bar, segments: [own] }], own.rgb, dir)[0];
        const under = bar.segments.filter((g) => below.some((c) => like(g.rgb, c)));
        const end = under.length ? under[under.length - 1].to : bar.segments[0].from;
        return segmentBoxes([{ ...bar, segments: [{ from: end, to: end, rgb }] }], rgb, dir)[0];
      });
      if (stacked.every(Boolean)) return { boxes: stacked, rgb };
    }
    return null;
  }

  async function locatePoints(args: { panelId?: string; seriesId: string; role: string; items: string[] }) {
    const panel = await takePanel(args.panelId);
    const find = findOf(panel);
    if (!find) throw new Error('locate_chart this panel first.');
    if (!panel.plot.series.some((s) => s.id === args.seriesId)) throw new Error(`No series "${args.seriesId}".`);
    let series = panel.plot.series.find((s) => s.id === args.seriesId)!;
    const dir = axisDir(panel.plot.value) ?? 'y';
    // Bars found on the pixels, when as many of the group's color as the LLM named: Jev's element boxes are
    // often no use (real bar-6: all nine at one spot, confidence 0.05).
    // Pale fills a little apart (real bar-13: pale blue, pale pink and gray within ΔE 18) need a finer tolerance.
    const pixel =
      args.role === 'bar-end'
        ? (pixelBars(panel, find, series, args.items.length) ?? pixelBars(panel, find, series, args.items.length, 10))
        : null;
    const found = pixel ? pixel.boxes : await askElements(find, args.items);
    if (pixel?.rgb && pixel.rgb !== series.rgb) {
      const rgb = pixel.rgb;
      commit((p) => setSeriesColor(p.plot, args.seriesId, rgb));
      series = ws.activePanel().plot.series.find((s) => s.id === args.seriesId)!;
    }
    const points: Point[] = [];
    const boxes: Box[] = [];
    const missed: string[] = [];
    found.forEach((b, i) => {
      if (!b) missed.push(`"${args.items[i]}"`);
      else {
        boxes.push(b);
        points.push(roughEnd(panel, b, args.role));
      }
    });
    if (!points.length) throw new Error('The decision model boxed none of the elements; describe them differently.');
    // Each point snaps with its own element's fill (box plots color each box), else the group's shared fill,
    // else the legend's. The shared fill becomes the group's color when the legend gave none or a different one:
    // a swatch is a few px, and a box around it that is a little off reads the text or the page.
    const fills = args.role === 'bar-end' ? boxes.map((b) => fillOf(b, dir)) : boxes.map(() => null);
    const off = (a: Rgb, b: Rgb) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    // The legend's color stands when some boxes hold it: boxes of thin stacked segments (a few px, while Jev's
    // boxes step by ~1% of the chart) are centered on the next segment as often as on their own (real bar-16).
    const legend = series.rgb;
    const held = legend ? fills.filter((f) => f && off(f, legend) <= 45).length : 0;
    // Else the fill of the longest boxes: a thin box's middle may be the next segment's.
    const lengths = boxes.map((b) => (dir === 'y' ? b.y1 - b.y0 : b.x1 - b.x0));
    const longest = Math.max(...lengths);
    const long = fills.filter((f, i) => f && lengths[i] >= 0.5 * longest);
    const common =
      legend && held >= Math.max(1, fills.length / 4)
        ? legend
        : (commonColor(long.length >= 1 && long.length < fills.length / 2 ? long : fills) ?? commonColor(fills));
    // (a color the pixels gave stays: other groups match their bars against it)
    if (!pixel?.rgb && common && (!series.rgb || off(common, series.rgb) > 45))
      commit((p) => setSeriesColor(p.plot, args.seriesId, common));
    const snapOn = ws.settings.agent.snap !== false;
    const reach = snapReach(img());
    const snapped = points.map((p, i) => {
      if (!snapOn) return { at: p, ok: false };
      // An element's own fill only where it differs from the group's by little (a box on the next bar would
      // read that bar's color); box plots, which color each box, have no common fill.
      // Bars of one group in different colors (real bar-15) snap with their own fill when the shared one finds
      // nothing.
      const own = fills[i];
      // A hollow bar found on the pixels snaps on what is under the point: its outline's color is also its
      // error bar's (real bar-9).
      const hollow = (boxes[i] as { hollow?: boolean }).hollow;
      const rgb = hollow ? null : own && (!common || off(own, common) <= 45) ? own : (common ?? own ?? series.rgb);
      const colors = own && rgb !== own ? [rgb, own] : [rgb];
      // A bar shaded along its length (real bar-3's gradients) differs from its middle at the end: the color a
      // little inside the rough end, last.
      if (args.role === 'bar-end' && rgb) {
        const b0 = boxes[i];
        const along = dir === 'y' ? b0.y1 - b0.y0 : b0.x1 - b0.x0;
        const c0 = centerOf(b0);
        const k = Math.min(10, 0.1 * along);
        const q =
          dir === 'y' ? { x: p.x, y: p.y + Math.sign(c0.y - p.y) * k } : { x: p.x + Math.sign(c0.x - p.x) * k, y: p.y };
        const near = fillOf({ x0: q.x - 3, y0: q.y - 3, x1: q.x + 3, y1: q.y + 3 }, dir);
        if (near && colors.every((c) => !c || off(c, near) > 20)) colors.push(near);
      }
      // The rough point on the box's edge gives the bar's end: the snapped end goes that way from the box middle.
      const mid = centerOf(boxes[i]);
      const lean = dir === 'y' ? p.y - mid.y : p.x - mid.x;
      const end: 1 | -1 | undefined = args.role !== 'bar-end' || Math.abs(lean) < 1 ? undefined : lean > 0 ? 1 : -1;
      // A box a little off the bar's end leaves the rough point out of reach: try again reaching twice as far,
      // from off the bar's middle across, where an error bar line runs through it.
      const b = boxes[i];
      const side = (dir === 'y' ? b.x1 - b.x0 : b.y1 - b.y0) / 4;
      const tries: [Point, number][] =
        args.role === 'bar-end'
          ? [
              [p, reach],
              [dir === 'y' ? { x: p.x + side, y: p.y } : { x: p.x, y: p.y + side }, reach],
              [dir === 'y' ? { x: p.x + side, y: p.y } : { x: p.x, y: p.y + side }, 2 * reach],
            ]
          : [[p, reach]];
      for (const c of colors)
        for (const [q, r] of tries) {
          const hit = snapChartPoint(img(), q, {
            rgb: c,
            role: args.role as ChartPointRole,
            valueDir: dir,
            reach: r,
            ...(end ? { end } : {}),
          });
          if (hit) return { at: hit.point, ok: true };
        }
      return { at: p, ok: false };
    });
    const r = (await act('add_points', {
      panelId: panel.id,
      seriesId: args.seriesId,
      points: snapped.map((q) => q.at),
      snap: false,
    })) as { points: { value?: number | null }[]; note: string };
    const unsnapped = snapped.filter((q) => snapOn && !q.ok).length;
    const vals = r.points.map(
      (p, i) => `${i + 1}: ${p.value ?? '?'}${snapOn && !snapped[i].ok ? ' (not snapped)' : ''}`,
    );
    const text = [
      `Added ${r.points.length} point(s): ${vals.join(', ')}.`,
      missed.length ? `Not found: ${missed.join(', ')}.` : '',
      unsnapped ? `${unsnapped} point(s) found nothing to snap to and stay where the box put them.` : '',
      r.note,
    ]
      .filter(Boolean)
      .join(' ');
    return { ok: true, result: text, image: await chartImage(find, 'reconstruction') };
  }
  // ------------------------------------------------------------ polar

  // The pie's circle from Jev's boxes. The crop box may take in labels outside the pie or hold only part of it
  // (pie-2: the left two thirds), so it bounds the search only loosely: a circle must overlap the boxes for most
  // of the smaller of the two. Fits from a seed alone (refineCircle, ~30 ms) need the seed within a quarter
  // radius of the center: first the boxes' middles, then a 5 × 5 grid over the boxes grown by a quarter, one
  // row at a time with a yield. Edge fits (~0.7 s when they fail on a 1600 px page) come last.
  async function pieCircle(box: Box, rough: Box): Promise<{ center: Point; r: number; rIn: number; how: string }> {
    const c = centerOf(box);
    const w = box.x1 - box.x0;
    const h = box.y1 - box.y0;
    const both = union([box, rough]);
    const overlap = (f: { center: Point; r: number }) => {
      const cb = { x0: f.center.x - f.r, y0: f.center.y - f.r, x1: f.center.x + f.r, y1: f.center.y + f.r };
      const ix = Math.max(0, Math.min(cb.x1, box.x1) - Math.max(cb.x0, box.x0));
      const iy = Math.max(0, Math.min(cb.y1, box.y1) - Math.max(cb.y0, box.y0));
      return (ix * iy) / Math.min(area(cb), area(box));
    };
    type Fit = NonNullable<ReturnType<typeof fitPieCircle>>;
    const ok = (f: ReturnType<typeof fitPieCircle>): f is Fit =>
      !!f &&
      f.how !== 'clicks' &&
      f.r >= 0.2 * Math.min(w, h) &&
      f.r <= 0.75 * Math.max(both.x1 - both.x0, both.y1 - both.y0) &&
      overlap(f) >= 0.6;
    // The circle most fits agree on, the larger on a tie.
    const pick = (fits: Fit[]) => {
      const same = (a: Fit, b: Fit) =>
        Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y) <= 3 && Math.abs(a.r - b.r) <= 3;
      return fits.reduce((b, f) => {
        const nf = fits.filter((g) => same(f, g)).length;
        const nb = fits.filter((g) => same(b, g)).length;
        return nf > nb || (nf === nb && f.r > b.r) ? f : b;
      });
    };
    const middles = [centerOf(box), centerOf(rough)].map((m) => fitPieCircle(img(), m)).filter(ok);
    if (middles.length) return pick(middles);
    const g = grow(both, 0.25, 0);
    const grid: Fit[] = [];
    for (let i = 0; i < 5; i++) {
      await breathe();
      for (let j = 0; j < 5; j++) {
        const f = fitPieCircle(img(), {
          x: g.x0 + ((j + 0.5) / 5) * (g.x1 - g.x0),
          y: g.y0 + ((i + 0.5) / 5) * (g.y1 - g.y0),
        });
        if (ok(f)) grid.push(f);
      }
    }
    if (grid.length) return pick(grid);
    for (const b of [box, rough]) {
      const m = centerOf(b);
      for (const edge of [
        { x: b.x1, y: m.y },
        { x: b.x0, y: m.y },
        { x: m.x, y: b.y0 },
        { x: m.x, y: b.y1 },
      ]) {
        await breathe();
        const f = fitPieCircle(img(), m, { edge });
        if (ok(f)) return f;
      }
    }
    return { center: c, r: Math.min(w, h) / 2, rIn: 0, how: 'clicks' };
  }

  async function locatePie(args: { name: string; description: string; panelId?: string; box?: Box }) {
    const notes: string[] = [];
    const { tight, rough } = await locate('locate_pie', args, notes);
    const panel = await targetPanel(args.name, args.panelId);
    await act('set_polar_kind', { panelId: panel.id, kind: 'pie' });
    const placed = await pieCircle(tight, rough);
    // Shares are angles about the center: where the slice boundaries meet pins it better than the rim (an
    // exploded pie's boundaries do not meet, and the rim's center stays). Not on a donut: its boundaries are
    // short, and their lines carried to the center missed it by more than the two rim circles do (real donuts
    // 7–9: 0.02–0.05 points worse).
    if (placed.how !== 'clicks' && placed.rIn < 0.25 * placed.r) {
      const apex = pieApex(img(), placed.center, placed.r, placed.rIn);
      if (apex) [placed.center, placed.how] = [apex.center, `${placed.how}, center from ${apex.lines} boundaries`];
    }
    await act('set_polar_circle', {
      panelId: panel.id,
      center: placed.center,
      radius: placed.r,
      ...(placed.rIn > 0 ? { hole: placed.rIn } : {}),
    });
    if (placed.how === 'clicks') notes.push('No clean circle in the box: check the circle on the image.');
    await breathe();
    let listing = '';
    try {
      const det = (await act('detect_slices', { panelId: panel.id })) as {
        slices: { index: number; percent: number; color: number[] }[];
      };
      listing = det.slices.map((s) => `${s.index}: ${s.percent}% rgb(${s.color.join(', ')})`).join('; ');
    } catch (err) {
      notes.push((err as Error).message);
    }
    finds.set(panel.id, { scale: page().scale, chart: tight, area: tight, ticks: [] });
    const region = grow(tight, 0.45, 20);
    const image = await renderView({ region, overlay: 'calibration', maxSide: VIEW.maxSide.panel });
    return {
      ok: true,
      result: [
        `Panel ${panel.id} "${panel.name}": circle radius ${round(placed.r, 2)} px, hole ${round(placed.rIn, 2)} px (${placed.how}).`,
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
    const { tight } = await locate('locate_polar_plot', args, notes);
    const panel = await targetPanel(args.name, args.panelId);
    await act('set_polar_kind', { panelId: panel.id, kind: 'polar-scatter' });
    const c = centerOf(tight);
    const radius = Math.min(tight.x1 - tight.x0, tight.y1 - tight.y0) / 2;
    await act('set_polar_circle', { panelId: panel.id, center: c, radius });
    finds.set(panel.id, { scale: page().scale, chart: tight, area: tight, ticks: [] });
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
    const find = findOf(panel);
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
    locate_boxes: locateBoxes,
    locate_pie: locatePie,
    locate_polar_plot: locatePolarPlot,
    check_panel: checkPanel,
  };

  return {
    prefetch,
    handles: (name) => name in specs,
    async call(name, args) {
      step = {};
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
