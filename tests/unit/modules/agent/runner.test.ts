// @vitest-environment jsdom
// The run loop with a scripted model, against a fake workspace whose pages can be re-rendered at another scale as
// source.ts does it. Pictures are not drawn (jsdom has no canvas); their notes and the messages are checked.
import assert from 'node:assert/strict';
import { makeImage } from '@tests/helpers/images.ts';
import { afterEach, beforeEach, test, vi } from 'vitest';
import { createPanel, createProject, rescalePanel } from '@/core/project/project.ts';
import { createAgentApi } from '@/modules/agent/api.ts';
import { createAgentRunner } from '@/modules/agent/runner.ts';
import type {
  ChatContentPart,
  ChatMessage,
  DecideFn,
  Panel,
  RunSettings,
  ToolKind,
  Workspace,
} from '@/shared/types/index.ts';

const rendered: number[] = [];
vi.mock('@/core/workspace/pdf-loader.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  canvasDataUrl: async () => 'data:image/jpeg;base64,',
  renderPdfPage: async (_doc: unknown, page: number) => {
    rendered.push(page);
    return { canvas: { width: 320, height: 400 }, scale: 1 };
  },
}));
beforeEach(() => {
  rendered.length = 0;
  const ctx = new Proxy(
    {},
    { get: (_t, k) => (k === 'measureText' ? () => ({ width: 10 }) : () => {}), set: () => true },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const CHART_SCALE = 3; // ToolHooks.minRenderScale of the chart tools

function setup({ pageCount = 1, pdf = false } = {}) {
  const tool: ToolKind = 'heatmap';
  const project = createProject(tool);
  project.activePanelId = project.panels[0].id;
  const pages = new Map<number, object>();
  const render = (scale: number) => {
    pages.clear();
    const [width, height] = [200 * scale, 100 * scale];
    for (let p = 1; p <= pageCount; p++)
      pages.set(p, { canvas: { width, height }, imageData: makeImage(width, height), scale });
    Object.assign(project.source!, { width, height, renderScale: scale, pageScale: scale });
  };
  project.source = { fileName: 'a.pdf', page: 1, pageCount } as typeof project.source;
  render(1);
  let kind: ToolKind = tool;
  // Page flips and re-renders wait for each other, as in source.ts.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = (fn: () => Promise<void>) => (queue = queue.then(fn)) as Promise<void>;
  const changeScale = (scale: number) =>
    inTurn(async () => {
      if (scale === project.source!.renderScale) return;
      await wait(5);
      for (const p of project.panels) rescalePanel(p, scale / project.source!.renderScale);
      render(scale);
    });
  const pagePanels = () => project.panels.filter((p) => p.page === project.source!.page && p.tool === kind);
  const activate = () => {
    if (!pagePanels().length) project.panels.push(createPanel('New', project.source!.page, kind));
    if (!pagePanels().some((p) => p.id === project.activePanelId)) project.activePanelId = pagePanels()[0].id;
  };
  const activePanel = () => project.panels.find((p) => p.id === project.activePanelId)!;
  const ws = {
    app: {
      project,
      pages,
      sourceCanvas: {},
      mode: null,
      pdfDoc:
        pdf || pageCount > 1
          ? { numPages: pageCount, getPage: async () => ({ getViewport: () => ({ width: 600 }) }) }
          : null,
    },
    settings: { agent: { snap: true } },
    zipExtras: [],
    tool: () => ({ kind }),
    setTool: (k: ToolKind) => {
      kind = k;
      activate();
      if (k === 'plot' && project.source!.renderScale < CHART_SCALE) void changeScale(CHART_SCALE);
    },
    goToPage: (page: number) =>
      inTurn(async () => {
        project.source!.page = page;
        activate();
      }),
    activePanel,
    pagePanels,
    currentPage: () => project.source!.page,
    canUndo: () => false,
    canRedo: () => false,
    changed: () => {},
    zoomToPoints: () => {},
    commit: (fn: (p: Panel) => void) => fn(activePanel()),
    resultFor: () => ({ error: 'Place the grid corners.' }),
    reviewStatus: null,
  } as unknown as Workspace;
  const runner = createAgentRunner(ws, createAgentApi(ws));
  return { ws, project, runner, changeScale, panel: project.panels[0] };
}

type Call = [name: string, args: object];
/** Answers request n (from 1) with turn n's calls, the last turn again after it. `before` is what the user does meanwhile. */
function script(turns: Call[][], before: (request: number) => unknown = () => {}) {
  const requests: ChatMessage[][] = [];
  const client: RunSettings['client'] = {
    chat: {
      send: async ({ chatRequest }) => {
        requests.push([...chatRequest.messages]);
        const n = requests.length;
        await before(n);
        const calls = turns[Math.min(n, turns.length) - 1];
        const toolCalls = calls.map(([name, args], i) => ({
          id: `${n}-${i}`,
          function: { name, arguments: JSON.stringify(args) },
        }));
        return { choices: [{ message: { content: '', ...(toolCalls.length ? { toolCalls } : {}) } }] };
      },
    },
  };
  /** The results of request n's calls, as the model reads them. */
  const results = (n: number) =>
    requests[n].flatMap((m) =>
      m.role === 'tool' && m.toolCallId!.startsWith(`${n}-`) ? [JSON.parse(m.content as string)] : [],
    );
  return { client, requests, results };
}
const run = (s: ReturnType<typeof setup>, m: ReturnType<typeof script>, over: Partial<RunSettings> = {}) =>
  s.runner.run({ client: m.client, llmModel: 'm', pages: [1], maxSteps: 12, ...over });

const finish: Call = ['finish', { summary: 'All done.' }];
const bar = (k = 1): Call => [
  'set_colorbar',
  { start: { x: 150 * k, y: 80 * k }, end: { x: 150 * k, y: 20 * k }, snap: false },
];

test("the runner's own tools take null for an optional argument that is not given", async () => {
  const s = setup();
  const m = script([[['view_page', { region: null, overlay: null }]], [finish]]);
  await run(s, m);
  assert.equal(m.results(1)[0].ok, true, JSON.stringify(m.results(1)[0]));
  // A missing required one is still named.
  const bad = script([[['view_pages_overview', { from: null, to: 2 }]], [finish]]);
  await run(setup(), bad);
  assert.match(bad.results(1)[0].error, /args\.from: required/);
});

test('a run is finished only when the model called finish', async () => {
  const ended = await run(setup(), script([[finish]]));
  assert.deepEqual([ended.finished, ended.summary], [true, 'All done.']);
  const cut = await run(setup(), script([[['get_state', {}]]]), { maxSteps: 3 });
  assert.deepEqual([cut.finished, cut.summary], [false, 'Stopped after 3 steps.']);
  // An answer cut off before its tool call, again and again.
  const silent = await run(setup(), script([[]]));
  assert.deepEqual([silent.finished, silent.summary], [false, 'The model stopped without a summary.']);
  const failing = await run(setup(), script([[['nope', {}]]]));
  assert.equal(failing.finished, false);
  assert.match(failing.summary, /^Stopped because 8 tool calls in a row failed/);
});

test('the opening overview shows the chosen pages', async () => {
  const opening = (m: ReturnType<typeof script>) => (m.requests[0][1].content as ChatContentPart[])[0];
  const m = script([[finish]]);
  await run(setup({ pageCount: 60 }), m, { pages: [1, 40], maxSteps: 1 });
  assert.deepEqual(rendered, [1, 40]);
  assert.match((opening(m) as { text: string }).text, /\nPages 1, 40 of 60\.$/);
  // At most 12 at a time, and view_pages_overview still takes a range.
  rendered.length = 0;
  const many = script([[['view_pages_overview', { from: 58, to: 80 }]], [finish]]);
  const pages = Array.from({ length: 20 }, (_, i) => i + 1);
  await run(setup({ pageCount: 60 }), many, { pages, maxSteps: 1 });
  assert.deepEqual(rendered, [...pages.slice(0, 12), 58, 59, 60]);
  assert.match((opening(many) as { text: string }).text, /\nPages 1–12 of 60\.$/);
});

test('coordinates read before a re-render are refused, all of that turn, without counting as failures', async () => {
  const s = setup({ pdf: true });
  const m = script([[['view_page', {}]], Array.from({ length: 10 }, () => bar()), [bar(2)], [finish]], (n) =>
    // The page is still being rendered when the answer arrives.
    n === 2 ? void s.changeScale(2) : undefined,
  );
  const out = await run(s, m);
  const refused = m.results(2);
  assert.equal(refused.length, 10);
  for (const r of refused) {
    assert.equal(r.ok, false);
    assert.match(r.error, /re-rendered: page 1 is now 400 × 200 px\..*Take a new view/);
    assert.doesNotMatch(r.error, /Attempt|blocked/);
  }
  // The next turn's coordinates are taken as they are, and nothing was stopped or blocked.
  assert.equal(m.results(3)[0].ok, true, JSON.stringify(m.results(3)[0]));
  assert.deepEqual(s.panel.colorbar.start, { x: 300, y: 160 });
  assert.equal(out.finished, true);
});

test('a turn without coordinates is carried out, and the model is told once about the new size', async () => {
  const s = setup({ pdf: true });
  const m = script(
    [
      [
        ['rename_panel', { name: 'a' }],
        ['view_page', {}],
      ],
      [bar(2)],
      [finish],
    ],
    (n) => (n === 1 ? s.changeScale(2) : undefined),
  );
  await run(s, m);
  const [renamed, viewed] = m.results(1);
  assert.equal(renamed.ok, true);
  assert.match(renamed.note, /page 1 is now 400 × 200 px/);
  assert.equal(viewed.note, undefined);
  assert.equal(m.results(2)[0].ok, true);
});

test('opening Plot during a heatmap run re-renders the page once, and the run goes on', async () => {
  const s = setup({ pdf: true });
  const m = script([[bar()], [bar(3)], [finish]], (n) => {
    if (n === 1) s.ws.setTool('plot');
  });
  const out = await run(s, m);
  assert.equal(s.ws.tool().kind, 'heatmap');
  assert.match(m.results(1)[0].error, /600 × 300 px/);
  assert.equal(m.results(2)[0].ok, true);
  assert.equal(out.finished, true);
});

test('a re-render the run causes itself is over before the first image', async () => {
  const s = setup({ pdf: true });
  const m = script([
    [['set_plot_axis', { axis: 'value', ticks: [10, 90].map((y) => ({ at: { x: 9, y }, value: y })) }]],
    [finish],
  ]);
  await run(s, m, { tool: 'plot' });
  assert.match((m.requests[0][1].content as { text: string }[])[0].text, /Page images are 600 × 300 px/);
  assert.equal(m.results(1)[0].ok, true, JSON.stringify(m.results(1)[0]));
});

test('decision mode: a box the decision model gave for the old image is not passed on', async () => {
  const s = setup({ pdf: true });
  const box = { left: 0.1, top: 0.1, right: 0.5, bottom: 0.5 };
  let asked = 0;
  const decide: DecideFn = async () => {
    if (++asked <= 9) await s.changeScale(asked % 2 ? 2 : 1);
    return { answers: { a: { box } } };
  };
  const ask: Call = ['ask', { questions: { a: { type: 'box', instructions: 'the heatmap' } } }];
  const m = script([[['rename_panel', { name: 'x' }]], ...Array.from({ length: 10 }, () => [ask]), [finish]]);
  const out = await run(s, m, { mode: 'decision', decide, maxSteps: 14 });
  for (let n = 2; n <= 10; n++) {
    assert.equal(m.results(n)[0].ok, false);
    assert.match(m.results(n)[0].error, /re-rendered/);
    assert.doesNotMatch(m.results(n)[0].error, /Attempt/);
  }
  assert.equal(m.results(11)[0].ok, true);
  assert.equal(out.finished, true);
});

test('decision mode: tick-label box numbers of the old image are refused too', async () => {
  const s = setup({ pdf: true });
  const ticks = [1, 2].map((mark) => ({ mark, value: mark }));
  const m = script([[['set_ticks', { ticks }]], [finish]], (n) => (n === 1 ? s.changeScale(2) : undefined));
  await run(s, m, { mode: 'decision', decide: async () => ({ answers: {} }) });
  assert.match(m.results(1)[0].error, /re-rendered/);
});
