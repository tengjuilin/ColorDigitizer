// Offline harness for the Plot and Polar decision tools (decision-tools-chart.ts): a fake workspace holding a
// chart fixture's pixels, a simulated decision model that answers boxes from the fixture's truth (rounded to
// two decimals like Jev, with seeded jitter), and a scripted LLM that calls the tools as the prompt says,
// reading tick values off the truth. It scores the extracted values against the truth:
//   bars and boxes: |value − truth| / the printed tick range; pies: |percent − truth| in points.
// No network, no cost. Used by decision-tools-chart.test.ts and, with browser-decoded pixels, by the real
// figure harness.

import { createPanel, createProject } from '@/core/project/project.ts';
import { createAgentApi } from '@/modules/agent/api.ts';
import { createChartDecisionTools } from '@/modules/agent/decision-tools-chart.ts';
import type { RenderViewOptions } from '@/modules/agent/runner.ts';
import { plotResult } from '@/modules/plot/plot-model.ts';
import { polarResult } from '@/modules/polar/polar-result.ts';
import type {
  Box,
  DecideFn,
  DecisionAnswer,
  Panel,
  PixelImage,
  PlotResult,
  PolarResult,
  RenderedView,
  RunUsage,
  ToolKind,
  Workspace,
} from '@/shared/types/index.ts';

/* ---------------------------------------------------------------- truth shapes (fixtures/charts/README.md) */

export interface TruthTick {
  pos: { x: number; y: number };
  value: number;
  label: string;
  box: Box;
}
export interface TruthAxis {
  side: 'bottom' | 'top' | 'left' | 'right';
  scale: 'linear' | 'log10' | 'category';
  ticks: TruthTick[];
}
export interface TruthPlot {
  name: string;
  tool: 'plot';
  kind: 'bar' | 'box' | 'scatter' | 'line';
  orientation?: 'vertical' | 'horizontal';
  stacked?: boolean;
  plotArea: Box;
  axes: { x: TruthAxis; y: TruthAxis };
  categories?: { name: string; center: number }[];
  series: { name: string; rgb: number[]; hollow?: boolean }[];
  bars?: {
    series: number;
    category: number;
    value: number;
    base: number;
    top: number;
    rect: Box;
    err?: [number, number];
    errPage?: [number, number];
    errDrawn?: string;
  }[];
  boxes?: { series: number; category: number; q: number[]; page: { center: number; halfWidth: number; q: number[] } }[];
  legend?: { box: Box; entries: { series: number; label: string; swatch: { x: number; y: number } }[] };
}
export interface TruthPie {
  name: string;
  tool: 'polar';
  kind: 'pie' | 'donut' | string;
  polar: {
    center: { x: number; y: number };
    radius: number;
    inner: number;
    slices: { name: string; percent: number; rgb: number[]; startDeg: number; endDeg: number; ring: number }[];
  };
}
export type TruthChart = TruthPlot | TruthPie;

/* ---------------------------------------------------------------- seeded noise */

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}

/* ---------------------------------------------------------------- fake workspace */

export function fakeWorkspace(img: PixelImage, tool: ToolKind) {
  const project = createProject(tool);
  const first: Panel = createPanel('Panel 1', 1, tool);
  project.panels = [first];
  project.activePanelId = first.id;
  project.source = {
    page: 1,
    pageCount: 1,
    width: img.width,
    height: img.height,
    renderScale: 1,
  } as typeof project.source;
  const canvas = { width: img.width, height: img.height };
  let kind = tool;
  const ws = {
    app: { project, sourceCanvas: canvas, pages: new Map([[1, { imageData: img, canvas }]]), mode: null },
    settings: { agent: { snap: true } },
    zipExtras: [],
    tool: () => ({ kind }),
    setTool: (k: ToolKind) => {
      kind = k;
    },
    activePanel: () => project.panels.find((p) => p.id === project.activePanelId)!,
    currentPage: () => 1,
    canUndo: () => false,
    canRedo: () => false,
    pushHistory: () => {},
    changed: () => {},
    commit: (fn: (p: Panel) => void) => fn(project.panels.find((p) => p.id === project.activePanelId)!),
    resultFor: (p: Panel) => (p.tool === 'plot' ? plotResult(p) : polarResult(p)),
    reviewStatus: null,
  } as unknown as Workspace;
  return { ws, project, api: createAgentApi(ws) };
}

/* ---------------------------------------------------------------- simulated decision model */

const quoted = (s: string) => [...s.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const pad = (b: Box, px: number): Box => ({ x0: b.x0 - px, y0: b.y0 - px, x1: b.x1 + px, y1: b.y1 + px });
const unionBoxes = (bs: Box[]): Box => ({
  x0: Math.min(...bs.map((b) => b.x0)),
  y0: Math.min(...bs.map((b) => b.y0)),
  x1: Math.max(...bs.map((b) => b.x1)),
  y1: Math.max(...bs.map((b) => b.y1)),
});

/** The box of a chart with its axes and tick labels (what Jev's find question asks). */
export function chartBox(c: TruthChart): Box {
  if (c.tool === 'polar') {
    const { center, radius } = c.polar;
    return { x0: center.x - radius, y0: center.y - radius, x1: center.x + radius, y1: center.y + radius };
  }
  return unionBoxes([c.plotArea, ...c.axes.x.ticks.map((t) => t.box), ...c.axes.y.ticks.map((t) => t.box)]);
}

// The page box of one element the scripted LLM described as `the "<series>" <what> at "<category>"`.
function elementBox(c: TruthPlot, desc: string): Box | null {
  const [sName, cName] = quoted(desc);
  const si = c.series.findIndex((s) => s.name === sName);
  const ci = (c.categories ?? []).findIndex((k) => k.name === cName);
  if (si < 0 || ci < 0) return null;
  const vertical = c.orientation !== 'horizontal';
  const bar = c.bars?.find((b) => b.series === si && b.category === ci);
  const across = (center: number, half: number, v0: number, v1: number): Box =>
    vertical
      ? { x0: center - half, x1: center + half, y0: Math.min(v0, v1), y1: Math.max(v0, v1) }
      : { y0: center - half, y1: center + half, x0: Math.min(v0, v1), x1: Math.max(v0, v1) };
  if (bar) {
    const r = bar.rect;
    const mid = vertical ? (r.x0 + r.x1) / 2 : (r.y0 + r.y1) / 2;
    const half = vertical ? (r.x1 - r.x0) / 2 : (r.y1 - r.y0) / 2;
    if (/upper error/.test(desc) && bar.errPage) return across(mid, half / 2, bar.errPage[1] - 2, bar.errPage[1] + 2);
    if (/lower error/.test(desc) && bar.errPage) return across(mid, half / 2, bar.errPage[0] - 2, bar.errPage[0] + 2);
    return { ...r };
  }
  const bx = c.boxes?.find((b) => b.series === si && b.category === ci);
  if (!bx) return null;
  const { center, halfWidth, q } = bx.page;
  const stat = ['whisker low', 'q1', 'median', 'q3', 'whisker high'].findIndex((w) => desc.includes(w));
  if (stat < 0) return across(center, halfWidth, q[0], q[4]);
  return across(center, stat === 0 || stat === 4 ? halfWidth / 2 : halfWidth, q[stat] - 2, q[stat] + 2);
}

export interface JevSim {
  /** Page px of uniform noise on each box edge before the two-decimal rounding. */
  jitter: number;
  seed: number;
  /**
   * Answer like real Jev at its worst (real bar-5, bar-6, bar-17): a plot-area box covering a random part of the
   * crop, every element box at one random spot, a legend-swatch box over half the region, and (odd seeds) a
   * page box over the chart's left 30% only.
   */
  bad?: boolean;
}

/** A decide() answering from the truth of the charts on the page. */
export function simulatedJev(charts: TruthChart[], sim: JevSim, frames: Map<string, RenderedView['frame']>): DecideFn {
  const rand = rng(sim.seed);
  const chartOf = (text: string) => charts.find((c) => text.includes(`"${c.name}"`)) ?? charts[0];
  let current = charts[0];
  let spot: { left: number; top: number; right: number; bottom: number } | undefined;
  return async ({ state, questions }) => {
    const frame = frames.get(state[0].image_url.url)!;
    const toAnswer = (b: Box | null): DecisionAnswer | undefined => {
      if (!b) return undefined;
      const j = () => (rand() * 2 - 1) * sim.jitter;
      const f = (v: number, o: number, side: number) => Math.round((((v + j() - o) * frame.scale) / side) * 100) / 100;
      const clamp = (v: number) => Math.min(1, Math.max(0, v));
      const [l, r] = [clamp(f(b.x0, frame.x0, frame.width)), clamp(f(b.x1, frame.x0, frame.width))].sort(
        (u, v) => u - v,
      );
      const [t, d] = [clamp(f(b.y0, frame.y0, frame.height)), clamp(f(b.y1, frame.y0, frame.height))].sort(
        (u, v) => u - v,
      );
      return { box: { left: l, top: t, right: r, bottom: d } };
    };
    const answers: Record<string, DecisionAnswer> = {};
    for (const [key, q] of Object.entries(questions)) {
      const text = q.instructions;
      if (q.type === 'noul') {
        answers[key] = { noul: 0.95 };
        continue;
      }
      if (key === 'chart') {
        current = chartOf(text);
        const b = pad(chartBox(current), 2);
        // Worst case, odd seeds: only the left 30% of the chart (real bar-5, bar-9, bar-14).
        if (sim.bad && sim.seed % 2 === 1 && current.tool === 'plot') b.x1 = b.x0 + 0.3 * (b.x1 - b.x0);
        answers[key] = toAnswer(b)!;
      } else if (sim.bad && current.tool === 'plot' && key !== 'pie') {
        const r = () => Math.round(rand() * 100) / 100;
        if (key === 'swatch') answers[key] = { box: { left: 0.2, top: 0.1, right: 0.8, bottom: 0.7 } };
        else {
          const [l, t] = [r() * 0.5, r() * 0.5];
          spot ??= { left: l, top: t, right: l + 0.1 + r() * 0.4, bottom: t + 0.1 + r() * 0.4 };
          answers[key] = { box: key === 'area' ? { left: l, top: t, right: l + 0.2, bottom: t + 0.3 } : spot };
        }
      } else if (key === 'area' && current.tool === 'plot') answers[key] = toAnswer(current.plotArea)!;
      else if (key === 'pie') answers[key] = toAnswer(chartBox(current))!;
      else if (key === 'swatch' && current.tool === 'plot') {
        const e = current.legend?.entries.find((x) => x.label === quoted(text)[0]);
        if (e)
          answers[key] = toAnswer({ x0: e.swatch.x - 5, y0: e.swatch.y - 5, x1: e.swatch.x + 5, y1: e.swatch.y + 5 })!;
      } else if (current.tool === 'plot') {
        const a = toAnswer(elementBox(current, text));
        if (a) answers[key] = a;
      }
    }
    return { answers, usage: { cost: 0 } };
  };
}

/* ---------------------------------------------------------------- fake renderView */

export function fakeRenderView(
  img: PixelImage,
  frames: Map<string, RenderedView['frame']>,
  marks: RenderViewOptions['marks'][],
) {
  let n = 0;
  return async (opts: RenderViewOptions = {}): Promise<RenderedView> => {
    const r = opts.region ?? { x0: 0, y0: 0, x1: img.width, y1: img.height };
    const w = r.x1 - r.x0;
    const h = r.y1 - r.y0;
    const scale = Math.min(4, (opts.maxSide ?? 1024) / Math.max(w, h));
    const frame = { x0: r.x0, y0: r.y0, scale, width: Math.round(w * scale), height: Math.round(h * scale) };
    const url = `data:fake,${n++}`;
    frames.set(url, frame);
    if (opts.marks?.length) marks.push(opts.marks);
    return { dataUrl: url, frame };
  };
}

/* ---------------------------------------------------------------- scripted LLM + scoring */

export interface Score {
  chart: string;
  /** Per value: the error as a fraction of the tick range (plots) or in percentage points (pies). */
  errors: number[];
  max: number;
  missing: number;
  log: string[];
}

const usage = (): RunUsage => ({
  llmCost: 0,
  promptTokens: 0,
  cachedTokens: 0,
  cacheWriteTokens: 0,
  completionTokens: 0,
  steps: 0,
  decisions: 0,
  decisionCost: 0,
});

/** Runs one chart of a page through the decision tools as the prompt tells the LLM to, and scores it. */
/** A real decision model instead of the simulated one (the browser harness): its decide and a renderView that
 * draws the page's pixels. */
export interface RealJev {
  decide: DecideFn;
  model: string;
  render: (opts: RenderViewOptions) => Promise<RenderedView>;
}

export async function runChart(
  img: PixelImage,
  charts: TruthChart[],
  chart: TruthChart,
  sim: JevSim,
  real?: RealJev,
): Promise<Score> {
  const tool = chart.tool;
  const { ws, api } = fakeWorkspace(img, tool);
  const frames = new Map<string, RenderedView['frame']>();
  const marks: RenderViewOptions['marks'][] = [];
  const realView = real
    ? async (opts: RenderViewOptions = {}) => {
        if (opts.marks?.length) marks.push(opts.marks);
        return real.render(opts);
      }
    : null;
  const tools = createChartDecisionTools(tool, ws, api, {
    renderView: realView ?? fakeRenderView(img, frames, marks),
    decide: real?.decide ?? simulatedJev(charts, sim, frames),
    ...(real ? { model: real.model } : {}),
    usage: usage(),
    kinds: ['bar', 'scatter', 'line'],
  });
  const log: string[] = [];
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await tools.call(name, args);
    log.push(`${name}: ${r.ok ? r.result : `ERROR ${r.error}`}`);
    if (!r.ok) throw new Error(`${name}: ${r.error}\n${log.join('\n')}`);
    return r;
  };
  const description = `the chart "${chart.name}"`;
  if (chart.tool === 'polar') return scorePie(chart, await runPie(call, ws, chart, description), log);
  return scorePlot(chart, await runPlot(call, ws, api, chart, description, marks), log);
}

type Call = (name: string, args: Record<string, unknown>) => Promise<unknown>;

async function runPie(call: Call, ws: Workspace, chart: TruthPie, description: string) {
  await call('locate_pie', { name: chart.name, description });
  return ws.activePanel();
}

async function runPlot(
  call: Call,
  ws: Workspace,
  api: ReturnType<typeof createAgentApi>,
  chart: TruthPlot,
  description: string,
  marks: RenderViewOptions['marks'][],
) {
  await call('locate_chart', { name: chart.name, description, kind: chart.kind === 'box' ? 'bar' : chart.kind });
  // The LLM reads each numbered label: the truth tick whose label box holds the numbered box's middle.
  const numbered = marks.at(-1) ?? [];
  const vertical = chart.orientation !== 'horizontal';
  const valueAxis = vertical ? chart.axes.y : chart.axes.x;
  const prefix = vertical ? 'y' : 'x';
  // The LLM reads the label beside each numbered box: the truth tick nearest it along the axis, within a third
  // of the tick spacing (a numbered box is a label or a tick mark).
  const along = (p: { x: number; y: number }) => (vertical ? p.y : p.x);
  const spacing = Math.min(
    ...valueAxis.ticks.slice(1).map((k, i) => Math.abs(along(k.pos) - along(valueAxis.ticks[i].pos))),
  );
  const read = numbered
    .filter((m) => m.label.startsWith(prefix))
    .map((m) => {
      const c = along({ x: (m.box.x0 + m.box.x1) / 2, y: (m.box.y0 + m.box.y1) / 2 });
      const t = valueAxis.ticks.reduce((b, k) => (Math.abs(along(k.pos) - c) < Math.abs(along(b.pos) - c) ? k : b));
      return Math.abs(along(t.pos) - c) < spacing / 3 ? { label: m.label, value: t.value } : null;
    })
    .filter((t): t is { label: string; value: number } => !!t);
  await call('set_axis_ticks', {
    axis: 'value',
    ticks: read,
    ...(valueAxis.scale === 'log10' ? { scale: 'log10' } : {}),
  });
  const cats = chart.categories ?? [];
  const hasLegend = !!chart.legend?.entries.length;
  const panelId = ws.activePanel().id;
  for (const [si, s] of chart.series.entries()) {
    const has = (ci: number) =>
      chart.kind === 'box'
        ? !!chart.boxes?.some((b) => b.series === si && b.category === ci)
        : !!chart.bars?.some((b) => b.series === si && b.category === ci);
    const shown = cats.filter((_, ci) => has(ci));
    if (chart.kind === 'box') {
      await call('locate_boxes', { name: s.name, items: shown.map((c) => `the "${s.name}" box plot at "${c.name}"`) });
      continue;
    }
    const r = (await call('add_legend_group', { name: s.name, swatch: hasLegend })) as { result: string };
    const seriesId = /seriesId (\S+?)\./.exec(r.result)![1];
    if (shown.length)
      await call('locate_points', {
        seriesId,
        role: 'bar-end',
        items: shown.map((c) => `the "${s.name}" bar at "${c.name}"`),
      });
  }
  const run = await api.run('set_categories', { panelId, names: cats.map((c) => c.name) }, { state: false });
  if (!run.ok) throw new Error(run.error);
  await call('check_panel', {});
  return ws.activePanel();
}

function scorePlot(chart: TruthPlot, panel: Panel, log: string[]): Score {
  const r = plotResult(panel) as PlotResult;
  const vertical = chart.orientation !== 'horizontal';
  const ticks = (vertical ? chart.axes.y : chart.axes.x).ticks.map((t) => t.value);
  const log10 = (vertical ? chart.axes.y : chart.axes.x).scale === 'log10';
  const tf = (v: number) => (log10 ? Math.log10(v) : v);
  const range = tf(Math.max(...ticks)) - tf(Math.min(...ticks));
  const errors: number[] = [];
  let missing = 0;
  const truths: { series: string; category: number; value: number }[] = [];
  for (const b of chart.bars ?? [])
    truths.push({ series: chart.series[b.series].name, category: b.category, value: chart.stacked ? b.top : b.value });
  for (const b of chart.boxes ?? [])
    ['whisker low', 'q1', 'median', 'q3', 'whisker high'].forEach((w, i) =>
      truths.push({ series: `${chart.series[b.series].name} ${w}`, category: b.category, value: b.q[i] }),
    );
  if (!('error' in r)) {
    for (const t of truths) {
      const s = panel.plot.series.find((x) => x.name === t.series);
      const p = s && r.points.find((q) => q.seriesId === s.id && q.category === t.category);
      if (!p || p.value === null) missing++;
      else errors.push(Math.abs(tf(p.value) - tf(t.value)) / range);
    }
  } else missing = truths.length;
  return { chart: chart.name, errors, max: Math.max(0, ...errors), missing, log };
}

function scorePie(chart: TruthPie, panel: Panel, log: string[]): Score {
  const r = polarResult(panel) as PolarResult;
  const errors: number[] = [];
  let missing = 0;
  const slices = 'error' in r ? [] : r.slices;
  // Match by color: the nearest measured slice to each true one, each used once.
  const used = new Set<string>();
  for (const t of chart.polar.slices) {
    let best: (typeof slices)[number] | null = null;
    let bestD = Infinity;
    for (const s of slices) {
      if (used.has(s.id)) continue;
      const d = Math.hypot(s.rgb[0] - t.rgb[0], s.rgb[1] - t.rgb[1], s.rgb[2] - t.rgb[2]);
      if (d < bestD) [best, bestD] = [s, d];
    }
    if (!best || bestD > 60) missing++;
    else {
      used.add(best.id);
      errors.push(Math.abs(best.percent - t.percent));
    }
  }
  return { chart: chart.name, errors, max: Math.max(0, ...errors), missing, log };
}
