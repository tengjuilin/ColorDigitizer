// Runs the extraction agent: an LLM (any OpenRouter chat model with vision
// and tools) drives the page through the typed agent API and looks at it
// through rendered page images with pixel rulers. `client` is an OpenRouter
// SDK client (or anything with chat.send).

import { rgbToHex } from 'colormeris';
import { colorAtT } from '@/core/imaging/colorbar.ts';
import { bilinear, cellSamplePolygon, outerCorners } from '@/core/imaging/grid.ts';
import { ticksWithT } from '@/core/project/project.ts';
import { canvasDataUrl, renderPdfPage } from '@/core/workspace/pdf-loader.ts';
import type {
  ActionArgs,
  Box,
  ChatMessage,
  ChatRequest,
  ColorDigitizerApi,
  HeatmapResult,
  Point,
  RenderedView,
  RunEventData,
  RunEventType,
  RunOutcome,
  RunSettings,
  StateSnapshot,
  ToolCallResult,
  Workspace,
} from '@/shared/types/index.ts';
import { capValues } from './chart-json.ts';
import { createRetryGuard, finishCheck, progressNote, pruneImages, toolResultText } from './llm.ts';
import { AGENT_PROFILES } from './profiles.ts';
import {
  addUsage,
  imagesMessage,
  newUsage,
  nudgeText,
  openingText,
  parseToolCalls,
  readsOffPage,
  rerenderText,
  splitImages,
} from './run-messages.ts';
import { labelPlace, markBoxes, niceStep, viewNote } from './runner-draw.ts';
import { drawPlotPanel, drawPolarPanel } from './runner-draw-chart.ts';
import { dropNulls, isArgs, validate } from './schema.ts';

const MAX_VIEW = 1024; // longest side of images sent to the LLM
const MAX_THUMBS = 12; // pages in one overview image
// Prompt caching (openrouter.ai/docs/guides/best-practices/prompt-caching):
// a top-level cache_control makes Anthropic models cache everything up to
// the last block and move the breakpoint forward each step, and the other
// providers cache the shared prefix on their own. The system prompt, the
// tools and the old messages are identical from step to step. The 1-hour
// lifetime costs more per write than the 5-minute one but a run can pause
// for longer than 5 minutes (a slow model, a stalled tab).
const CACHE_CONTROL: ChatRequest['cacheControl'] = { type: 'ephemeral', ttl: '1h' };
// Rulers sit outside the picture on the right and bottom, so image pixel
// (0, 0) is exactly the top-left corner of the region shown. (With rulers on
// the left and top, models that measure from the image corner were off by
// the ruler width divided by the zoom.)
const RULER = { right: 50, bottom: 24 };

/** Arguments of the runner's own tools (RUNNER_TOOLS in llm.ts) after validateRunnerTool. */
interface RunnerArgsMap {
  view_page: { region?: Box; overlay?: 'none' | 'calibration' | 'reconstruction' };
  view_pages_overview: { from: number; to: number };
  finish: { summary: string };
}

/** What api.run returns, read loosely (result and state exist only on success). */
type RunResult = { ok: boolean; result?: unknown; error?: string; notes?: string[]; state?: StateSnapshot };

/** renderView's options: `region` and `marks` in page pixels; the rest as documented there. */
export interface RenderViewOptions {
  region?: Box | null;
  overlay?: string;
  maxSide?: number;
  rulers?: boolean;
  marks?: { box: Box; label: string; color?: string }[];
  minSide?: number;
  zoom?: boolean;
}

/** renderView: an image of the page or a region of it for a model. */
export type RenderViewFn = (opts?: RenderViewOptions) => Promise<RenderedView>;

type ToView = (p: Point) => Point;

export function createAgentRunner(ws: Workspace, api: ColorDigitizerApi) {
  const { app } = ws;

  // ------------------------------------------------------------ images

  // Page (or region) image with rulers in page pixels and optional overlay.
  // `marks` are numbered boxes ({box, label}) drawn on top. Without rulers
  // (images for the decision model) the picture is padded with white to at
  // least `minSide` on each side and `frame` maps it back to the page.
  async function renderView({
    region,
    overlay = 'none',
    maxSide = MAX_VIEW,
    rulers = true,
    marks = [],
    minSide = 0,
    zoom = true,
  }: RenderViewOptions = {}): Promise<RenderedView> {
    const page = app.pages.get(ws.currentPage());
    if (!page) throw new Error('No page is shown.');
    const src = page.canvas;
    let { x0, y0, x1, y1 } = region || { x0: 0, y0: 0, x1: src.width, y1: src.height };
    [x0, x1] = [Math.max(0, Math.min(x0, x1)), Math.min(src.width, Math.max(x0, x1))];
    [y0, y1] = [Math.max(0, Math.min(y0, y1)), Math.min(src.height, Math.max(y0, y1))];
    const w = x1 - x0;
    const h = y1 - y0;
    if (w < 4 || h < 4) throw new Error('Region is too small or outside the page.');
    const scale = Math.min(6, maxSide / Math.max(w, h));
    const W = Math.round(w * scale);
    const H = Math.round(h * scale);
    const out = document.createElement('canvas');
    out.width = rulers ? W + RULER.right : Math.max(W, minSide);
    out.height = rulers ? H + RULER.bottom : Math.max(H, minSide);
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.imageSmoothingEnabled = scale < 1;
    ctx.drawImage(src, x0, y0, w, h, 0, 0, W, H);
    const toView: ToView = (p) => ({ x: (p.x - x0) * scale, y: (p.y - y0) * scale });

    if (overlay !== 'none') drawPanels(ctx, toView, overlay);
    drawMarks(ctx, toView, marks);
    const frame = { x0, y0, scale, width: out.width, height: out.height };
    if (!rulers) return { dataUrl: await canvasDataUrl(out, 'image/png'), frame };

    // Rulers (bottom and right) with faint guide lines across the picture.
    const step = niceStep(scale);
    ctx.font = '11px sans-serif';
    ctx.fillStyle = '#000';
    ctx.strokeStyle = 'rgba(0, 170, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) {
      const vx = Math.round(toView({ x, y: 0 }).x) + 0.5;
      ctx.beginPath();
      ctx.moveTo(vx, 0);
      ctx.lineTo(vx, H + 5);
      ctx.stroke();
      ctx.fillText(String(Math.round(x)), Math.min(Math.max(vx, 12), W - 12), H + 8);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) {
      const vy = Math.round(toView({ x: 0, y }).y) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, vy);
      ctx.lineTo(W + 5, vy);
      ctx.stroke();
      ctx.fillText(String(Math.round(y)), W + 8, Math.min(Math.max(vy, 7), H - 7));
    }
    if (zoom)
      ws.zoomToPoints([
        { x: x0, y: y0 },
        { x: x1, y: y1 },
      ]);
    return {
      dataUrl: await canvasDataUrl(out, 'image/jpeg', 0.9),
      note: viewNote({ page: ws.currentPage(), region: { x0, y0, x1, y1 }, scale, width: W, height: H }),
      region: { x0, y0, scale },
      frame,
    };
  }

  // Numbered boxes (tick-label candidates; `color` optional), numbers
  // outside the box where they cover no other box (labelPlace).
  function drawMarks(ctx: CanvasRenderingContext2D, toView: ToView, marks: NonNullable<RenderViewOptions['marks']>) {
    ctx.font = 'bold 16px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const boxes = markBoxes(
      marks.map((m) => m.box),
      toView,
    );
    const { width, height } = ctx.canvas;
    marks.forEach((m, i) => {
      const b = boxes[i];
      const color = m.color || '#1565ff';
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      const tw = ctx.measureText(m.label).width + 8;
      const at = labelPlace(b, tw, boxes, width, height);
      ctx.fillStyle = color;
      ctx.fillRect(at.x0, at.y0, tw, 20);
      ctx.fillStyle = '#fff';
      ctx.fillText(m.label, at.x0 + 4, at.y0 + 11);
    });
  }

  function drawPanels(ctx: CanvasRenderingContext2D, toView: ToView, overlay: string) {
    const line = (a: Point, b: Point, color: string, width = 1.5) => {
      const p = toView(a);
      const q = toView(b);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    for (const panel of ws.pagePanels()) {
      if (panel.tool === 'plot') drawPlotPanel(ctx, toView, panel, overlay);
      if (panel.tool === 'polar') drawPolarPanel(ctx, toView, panel, overlay);
      if (panel.tool !== 'heatmap') continue;
      const g = panel.grid;
      if (g.corners && overlay === 'reconstruction') {
        const res = ws.resultFor(panel) as HeatmapResult;
        if (res.cells) {
          for (let r = 0; r < g.rows; r++) {
            for (let c = 0; c < g.cols; c++) {
              // Empty and off-map cells have no value to repaint.
              if (res.cells[r][c].empty || res.cells[r][c].status === 'off-map') continue;
              const poly = cellSamplePolygon(g, r, c, res.cells[r][c].radius).map(toView);
              ctx.beginPath();
              poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
              ctx.closePath();
              ctx.fillStyle = rgbToHex(colorAtT(res.samples, res.cells[r][c].t));
              ctx.fill();
              if (res.cells[r][c].flagged) {
                ctx.strokeStyle = '#ff3b30';
                ctx.lineWidth = 2;
                ctx.stroke();
              }
            }
          }
        }
      }
      if (g.corners && overlay === 'calibration') {
        // Same grid as the workspace draws: through the dot centers for a dot plot.
        const dots = g.anchor === 'centers';
        const frame = dots ? g.corners : outerCorners(g);
        const nu = dots ? g.cols - 1 : g.cols;
        const nv = dots ? g.rows - 1 : g.rows;
        for (let c = 0; c <= nu; c++)
          line(bilinear(frame, c / nu, 0), bilinear(frame, c / nu, 1), '#e22bd0', c % nu ? 1 : 2);
        for (let r = 0; r <= nv; r++)
          line(bilinear(frame, 0, r / nv), bilinear(frame, 1, r / nv), '#e22bd0', r % nv ? 1 : 2);
      }
      const cb = panel.colorbar;
      if (cb.start && cb.end && overlay === 'calibration') {
        line(cb.start, cb.end, '#f29900', 2);
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (const k of ticksWithT(cb)) {
          const p = toView(k as Point);
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4, 0, 2 * Math.PI);
          ctx.fillStyle = '#f29900';
          ctx.fill();
          // A white halo keeps the value readable on a dark bar.
          ctx.lineWidth = 3;
          ctx.strokeStyle = '#fff';
          ctx.strokeText(`${k.value}`, p.x + 7, p.y);
          ctx.fillStyle = '#000';
          ctx.fillText(`${k.value}`, p.x + 7, p.y);
        }
      }
    }
  }

  // Thumbnails of the given pages, in ascending order; pages past MAX_THUMBS are left out.
  async function renderOverview(wanted: number[]): Promise<RenderedView> {
    if (!app.pdfDoc) throw new Error('The file has one page; use view_page.');
    const n = app.pdfDoc.numPages;
    const pages = wanted.filter((p) => p >= 1 && p <= n).slice(0, MAX_THUMBS);
    if (!pages.length) throw new Error(`Pages run from 1 to ${n}.`);
    const thumbs: { p: number; canvas: HTMLCanvasElement }[] = [];
    for (const p of pages) {
      const page = await app.pdfDoc.getPage(p);
      const vw = page.getViewport({ scale: 1 }).width;
      thumbs.push({ p, canvas: (await renderPdfPage(app.pdfDoc, p, 320 / vw)).canvas });
    }
    const cols = Math.min(4, thumbs.length);
    const cw = 330;
    const ch = Math.max(...thumbs.map((t) => t.canvas.height)) + 26;
    const out = document.createElement('canvas');
    out.width = cols * cw;
    out.height = Math.ceil(thumbs.length / cols) * ch;
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = '#ddd';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.font = 'bold 16px sans-serif';
    thumbs.forEach((t, i) => {
      const x = (i % cols) * cw + 5;
      const y = Math.floor(i / cols) * ch;
      ctx.fillStyle = '#000';
      ctx.fillText(`Page ${t.p}`, x, y + 18);
      ctx.drawImage(t.canvas, x, y + 24);
    });
    const [from, to] = [pages[0], pages[pages.length - 1]];
    const shown = to - from === pages.length - 1 ? `${from}–${to}` : pages.join(', ');
    return { dataUrl: await canvasDataUrl(out, 'image/jpeg', 0.85), note: `Pages ${shown} of ${n}.` };
  }

  // ------------------------------------------------------------ run

  // settings: {client, llmModel, pages: [n], maxSteps, signal,
  // onEvent(type, data), focus, mode, decide, decisionModel}. `focus`
  // ({panelId, note}) asks the agent to fix one rejected panel. mode
  // "decision" gives the LLM the tools of agent/decide.ts, answered with
  // `decide` (agent/openrouter-client.ts) by `decisionModel`.
  async function run(settings: RunSettings): Promise<RunOutcome> {
    const {
      client,
      llmModel,
      pages,
      maxSteps = 60,
      signal,
      onEvent = () => {},
      focus,
      systemPrompt,
      mode = 'agent',
      decide,
      decisionModel,
      tool = 'heatmap',
      kinds = ['bar', 'scatter', 'line'],
    } = settings;
    const decisionMode = mode === 'decision';
    const profile = AGENT_PROFILES[tool];
    if (decisionMode && !profile.decision) throw new Error(`The ${tool} agent has no decision mode yet.`);
    const runnerTools = profile.runnerTools;
    // One id for the whole run keeps the requests on the provider that
    // holds the cache (sticky routing).
    const sessionId = `colordigitizer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const usage = newUsage();
    const emit = (type: RunEventType, data: object) => onEvent(type, { ...data, usage: { ...usage } } as RunEventData);

    // The run works on its own page and panel, whatever the user looks at meanwhile: `stay` goes back there after
    // every wait and before every step. Without it a page flipped while the model was thinking sent the next steps
    // to another panel.
    const file = app.project.source!;
    // The run's tool may not be the one shown: a redo of another tool's panel, or a switch while the SDK loaded.
    if (ws.tool().kind !== tool) {
      ws.setTool(tool, { quiet: true });
      // A chart tool may re-render a PDF sharper. goToPage waits for that, so the first image and the coordinates
      // the model reads from it are those of the new scale.
      await ws.goToPage(ws.currentPage(), { keepActive: true });
    }
    const here = () => ({ tool: ws.tool().kind, page: ws.currentPage(), panelId: app.project.activePanelId });
    let place = here();
    // Where the run's own action went, from its arguments: the page shown may be the user's again by now.
    const follow = (name: string, args: ActionArgs) => {
      const find = (id: unknown) => app.project.panels.find((p) => p.id === id);
      const page = name === 'go_to_page' ? (args.page as number) : (find(args.panelId)?.page ?? place.page);
      const active = find(app.project.activePanelId);
      place = active?.page === page ? { tool: active.tool, page, panelId: active.id } : { ...place, page };
    };
    const otherFile = () => app.project.source !== file;
    // A re-render at another resolution (the user picks one, or opens Plot or Polar for the first time) moves the
    // panels with the page, but not the coordinates the model or a tool under way has read. `stay` counts them.
    let scale = file.renderScale;
    let renders = 0;
    let toolRender: number | null = null; // `renders` when the tool under way started
    const rerendered = () => rerenderText(app.project.source!);
    async function stay() {
      signal?.throwIfAborted(); // after Stop the page is the user's again
      if (otherFile()) throw new Error('Another file was opened during the run.');
      const { tool: kind, page, panelId } = place;
      do {
        if (ws.tool().kind !== kind) ws.setTool(kind, { quiet: true });
        // On the run's own page too: this waits for a re-render under way, which would otherwise land in the step.
        await ws.goToPage(page, { keepActive: true });
        if (otherFile()) throw new Error('Another file was opened during the run.');
      } while (ws.tool().kind !== kind);
      if (ws.currentPage() !== page) {
        place = here();
        throw new Error(`Page ${page} could not be shown.`);
      }
      if (app.project.activePanelId !== panelId && ws.pagePanels().some((p) => p.id === panelId)) {
        app.project.activePanelId = panelId;
        ws.changed();
      }
      if (file.renderScale !== scale) {
        scale = file.renderScale;
        renders++;
      }
      if (toolRender !== null && renders !== toolRender) throw new Error(rerendered());
    }
    const act: ColorDigitizerApi['run'] = async (name, args = {}, opts) => {
      await stay();
      const r = await api.run(name, args, opts);
      if (r.ok) follow(name, args);
      return r;
    };
    const decision = decisionMode
      ? profile.decision!.create(
          ws,
          { ...api, run: act },
          {
            renderView: async (opts) => {
              await stay();
              const view = await renderView(opts);
              await stay();
              return view;
            },
            decide: async (...args) => {
              const res = await decide!(...args);
              await stay();
              return res;
            },
            stay,
            model: decisionModel,
            usage,
            signal,
            kinds,
          },
        )
      : null;
    const llmActions = decisionMode ? profile.decision!.actions : profile.llmActions;
    // What the model has looked at and built, so it cannot stop after the
    // first heatmap (see finishCheck).
    const viewedPages = new Set<number>();
    // Decision mode skips the final look at every page: the LLM lists the
    // heatmaps of a page before locating them, and the look costs an image.
    const finishState = { checked: decisionMode, refusals: 0 };
    const runPanels = () =>
      app.project.panels
        .filter((p) => p.tool === tool && pages.includes(p.page) && profile.inRun(p, kinds))
        .map((p) => ({
          id: p.id,
          name: p.name,
          page: p.page,
          ready: !ws.resultFor(p).error,
          started: profile.started(p),
        }));
    const thing = profile.thing;
    const progress = () => progressNote({ pages, viewedPages, panels: runPanels(), currentPage: place.page, thing });

    async function callTool(name: string, args: ActionArgs): Promise<ToolCallResult> {
      if (decision?.handles(name)) return decision.call(name, args);
      if (llmActions.includes(name)) {
        if (name === 'go_to_page' && !pages.includes(args.page as number))
          return { ok: false, error: `Page ${args.page} is not part of this run (pages ${pages.join(', ')}).` };
        const r: RunResult = await act(name, args);
        // Long chart results are cut for the LLM (the user's export keeps them whole).
        if (name === 'get_results' && tool !== 'heatmap' && r.ok) r.result = capValues(r.result);
        // In decision mode a new page comes with its image (one step less).
        if (decisionMode && name === 'go_to_page' && r.ok) {
          viewedPages.add(place.page);
          return { ok: true, result: `Page ${args.page} shown.`, image: await renderView() };
        }
        // Keep results small: the active panel instead of the full state
        // (in decision mode without its label lists).
        if (r.state) {
          const { state, ...rest } = r;
          const active = state.panels.find((p) => p.id === state.activePanelId);
          return { ...rest, activePanel: profile.brief(active, decisionMode), page: state.source?.page };
        }
        return r;
      }
      if (!runnerTools[name]) return { ok: false, error: `Unknown tool "${name}".` };
      if (isArgs(args)) args = dropNulls(args); // null for "not given", as normalizeArgs does for the API's actions
      const errs = validate(runnerTools[name].args, args);
      if (errs.length) return { ok: false, error: errs.join('; ') };
      if (name === 'view_page') {
        const image = await renderView(args as RunnerArgsMap['view_page']);
        viewedPages.add(place.page);
        return { ok: true, image };
      }
      if (name === 'view_pages_overview') {
        const { from, to } = args as RunnerArgsMap['view_pages_overview'];
        const first = Math.max(1, from);
        const count = Math.min(MAX_THUMBS, Math.max(0, to - first + 1));
        return { ok: true, image: await renderOverview(Array.from({ length: count }, (_, i) => first + i)) };
      }
      if (name === 'finish' && !focus) {
        const why = finishCheck({ pages, viewedPages, panels: runPanels(), ...finishState, thing });
        if (why) {
          finishState.refusals++;
          if (why.checklist) finishState.checked = true;
          emit('assistant', { text: `(finish refused) ${why.message}` });
          return { ok: true, finished: false, result: why.message };
        }
      }
      return { ok: true, result: null };
    }

    const s = app.project.source!;
    // A redo starts on its panel, so actions without a panelId reach it and not a neighbour.
    const first: RunResult = focus
      ? await act('select_panel', { panelId: focus.panelId })
      : await act('go_to_page', { page: pages[0] });
    const panelsNow = (((await act('get_state')) as RunResult).result as StateSnapshot).panels;
    const target = focus && panelsNow.find((p) => p.id === focus.panelId);
    const focused = profile.focusText(target, focus?.note, decisionMode);
    if (!first.ok) throw new Error(first.error);
    const opening = pages.length > 1 && app.pdfDoc ? await renderOverview(pages) : await renderView();
    if (!(pages.length > 1 && app.pdfDoc)) viewedPages.add(place.page);
    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: systemPrompt || (decisionMode ? profile.decision!.prompt(kinds) : profile.systemPrompt(kinds)),
      },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: openingText({ source: s, pages, panels: panelsNow, focus: focused, note: opening.note }),
          },
          { type: 'image_url', imageUrl: { url: opening.dataUrl } },
        ],
      },
    ];
    const tools = decisionMode ? profile.decision!.llmTools() : profile.llmTools();
    let nudges = 0;
    const guard = createRetryGuard();
    let summary: string | null = null;
    let finished = false;
    let told = renders; // the re-renders the model knows of

    while (usage.steps < maxSteps && summary === null) {
      if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      usage.steps++;
      const known = told;
      emit('thinking', { step: usage.steps });
      const res = await client.chat.send(
        {
          chatRequest: {
            model: llmModel,
            messages: pruneImages(messages),
            tools,
            toolChoice: 'auto',
            maxTokens: 4096,
            cacheControl: CACHE_CONTROL,
            sessionId,
          },
        },
        { signal },
      );
      const msg = res.choices?.[0]?.message;
      if (!msg) throw new Error('The model returned no message.');
      addUsage(usage, res.usage);
      messages.push({
        role: 'assistant',
        content: (msg.content ?? '') as string,
        ...(msg.toolCalls?.length ? { toolCalls: msg.toolCalls } : {}),
      });
      const text = typeof msg.content === 'string' ? msg.content : '';
      if (text.trim()) emit('assistant', { text });
      if (!msg.toolCalls?.length) {
        if (++nudges > 2) break;
        messages.push({ role: 'user', content: nudgeText(progress(), thing) });
        continue;
      }
      nudges = 0;
      const images: RenderedView[] = [];
      const calls = parseToolCalls(msg.toolCalls);
      await stay();
      // The decision model's boxes for this turn's locate_heatmap calls
      // are asked all at once; the calls themselves run in order below.
      decision?.prefetch(calls);
      for (const { id, name, args } of calls) {
        let result: ToolCallResult | null =
          args === null ? { ok: false, error: 'Arguments are not valid JSON.' } : null;
        // Retries are counted per tool and panel (the one named, else the active one).
        const panelKey = (args?.panelId as string | undefined) || ws.activePanel()?.id;
        // Failed only because the page was re-rendered: not the model's mistake, so not counted as an attempt.
        let excused = false;
        if (!result) {
          emit('tool', { name, args });
          // A task boundary before each tool: its pixel work is synchronous,
          // and the card's clock and the log only update in between.
          await new Promise((resolve) => setTimeout(resolve, 0));
          await stay();
          result = guard.before(name, panelKey);
          if (!result && renders !== known && readsOffPage(args)) {
            result = { ok: false, error: rerendered() };
            excused = true;
          }
          if (!result) {
            const at = renders;
            toolRender = at;
            try {
              result = await callTool(name, args!); // null args already gave a result above
            } catch (err) {
              if (signal?.aborted || otherFile()) throw err;
              result = { ok: false, error: (err as Error).message };
            } finally {
              toolRender = null;
            }
            excused = !result.ok && renders !== at;
          }
        }
        if (!excused) result = guard.after(name, panelKey, result);
        if (name === 'finish' && result.ok && result.finished !== false) {
          summary = args!.summary as string;
          finished = true;
        }
        // Decision tools report what the decision model and the app found.
        if (result.ok && decision?.handles(name) && typeof result.result === 'string')
          emit('result', { name, text: result.result });
        const split = splitImages(result);
        result = split.result;
        // Told once, with the first result after the re-render. (First in the text: long results are cut at the end.)
        if (renders !== told) {
          told = renders;
          for (const im of images) im.note = `Drawn before the page was re-rendered. ${im.note ?? ''}`;
          if (result.error !== rerendered()) result = { note: rerendered(), ...result };
        }
        images.push(...split.images);
        if (!result.ok) emit('tool-error', { name, error: result.error });
        messages.push({ role: 'tool', toolCallId: id, content: toolResultText(result) });
      }
      if (images.length) messages.push(imagesMessage(images));
      if (guard.stop) {
        emit('tool-error', { name: 'run', error: `Stopped: ${guard.stop}` });
        summary = `Stopped because ${guard.stop}.`;
      }
    }

    const out: RunOutcome = {
      summary:
        summary ??
        (usage.steps >= maxSteps ? `Stopped after ${maxSteps} steps.` : 'The model stopped without a summary.'),
      finished,
      usage,
    };
    emit('done', out);
    return out;
  }

  return { run, renderView, renderOverview };
}
