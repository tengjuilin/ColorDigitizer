// @vitest-environment jsdom
// The agent API against a fake workspace: result JSON is built once per result, reviews go stale with the values.
import assert from 'node:assert/strict';
import { beforeEach, test, vi } from 'vitest';
import { rectCorners } from '@/core/imaging/grid.ts';
import { createPanel, createProject } from '@/core/project/project.ts';
import { createAgentApi } from '@/modules/agent/api.ts';
import * as schema from '@/modules/agent/schema.ts';
import type {
  HeatmapResult,
  MapResult,
  Panel,
  PanelResult,
  RoiResult,
  StateSnapshot,
  ToolKind,
  Workspace,
} from '@/shared/types/index.ts';

vi.mock('@/modules/agent/schema.ts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/modules/agent/schema.ts')>();
  return { ...mod, heatmapResultJson: vi.fn(mod.heatmapResultJson) };
});
const built = vi.mocked(schema.heatmapResultJson);
// (A block body: a function returned from beforeEach runs as its teardown.)
beforeEach(() => {
  built.mockClear();
});

// A 2 × 2 heatmap result with the given values.
function heatmapResult(values: number[]): HeatmapResult {
  const cell = (value: number) => ({ value, t: value, deltaE: 1, flagged: false, rgb: [value, 0, 0] });
  return {
    rows: 2,
    cols: 2,
    cells: [
      [cell(values[0]), cell(values[1])],
      [cell(values[2]), cell(values[3])],
    ],
    scale: 'linear',
  } as unknown as HeatmapResult;
}

// A workspace with one calibrated heatmap panel. resultFor caches like the real one: the same object while
// the panel's grid geometry, colorbar and settings are unchanged (labels are not part of the key).
function setup() {
  const project = createProject('heatmap');
  const panel = project.panels[0];
  panel.grid.corners = rectCorners({ x: 0, y: 0 }, { x: 20, y: 20 });
  panel.grid.rows = 2;
  panel.grid.cols = 2;
  project.activePanelId = panel.id;
  project.source = { page: 1, pageCount: 1, width: 100, height: 100, renderScale: 1 } as typeof project.source;
  let values = [0, 1, 2, 3];
  const cache = new Map<string, { key: string; result: PanelResult }>();
  const ws = {
    app: { project, sourceCanvas: {}, pages: new Map(), mode: null },
    zipExtras: [],
    tool: () => ({ kind: 'heatmap' }),
    activePanel: () => panel,
    currentPage: () => 1,
    canUndo: () => false,
    canRedo: () => false,
    changed: () => {},
    commit: (fn: (p: Panel) => void) => fn(panel),
    resultFor: (p: Panel) => {
      const key = JSON.stringify([p.grid.corners, p.grid.rows, p.grid.cols, p.colorbar, p.settings, values]);
      const hit = cache.get(p.id);
      if (hit?.key === key) return hit.result;
      const result = heatmapResult(values);
      cache.set(p.id, { key, result });
      return result;
    },
    reviewStatus: null,
  } as unknown as Workspace;
  const api = createAgentApi(ws);
  return { api, ws, panel, setValues: (v: number[]) => (values = v) };
}

const stateOf = (r: { ok: boolean; state?: StateSnapshot }) => r.state!;

test('state is built from one result JSON per result, rebuilt when the labels change', async () => {
  const { api } = setup();
  await api.run('get_state');
  assert.equal(built.mock.calls.length, 1);
  await api.run('get_state');
  await api.run('get_questions');
  assert.equal(built.mock.calls.length, 1);

  // Labels are outside the result key but inside the JSON.
  const r = await api.run('set_labels', { rows: ['a', 'b'] });
  assert.ok(r.ok);
  assert.equal(built.mock.calls.length, 2);
  const res = await api.run('get_results');
  assert.deepEqual((res as { result: { rowLabels: string[] } }).result.rowLabels, ['a', 'b']);
  assert.equal(built.mock.calls.length, 2);
});

test('state: false skips the snapshot of a mutating action', async () => {
  const { api } = setup();
  const r = await api.run('set_labels', { cols: ['x', 'y'] }, { state: false });
  assert.deepEqual(r, { ok: true, result: null });
  assert.equal(built.mock.calls.length, 0);
  assert.ok(stateOf(await api.run('set_labels', { cols: ['x', 'z'] })).panels.length);
});

test('a review goes stale when the values change, and results are not mutated in the cache', async () => {
  const { api, ws, panel, setValues } = setup();
  assert.ok((await api.run('set_review', { status: 'accepted' })).ok);
  assert.equal(api.reviewStatus(panel), 'accepted');
  const first = (await api.run('get_results')) as { result: Record<string, unknown> };
  assert.equal((first.result.review as { status: string }).status, 'accepted');
  setValues([3, 2, 1, 0]);
  assert.equal(api.reviewStatus(panel), 'stale');
  const st = stateOf(await api.run('set_labels', { rows: ['r1', 'r2'] }));
  assert.equal(st.panels[0].review!.status, 'stale');
  // The first answer kept what it said.
  assert.equal((first.result.review as { status: string }).status, 'accepted');
});

test('answers apply by question type: a human accept sets the review', async () => {
  const { api, ws, panel } = setup();
  const qs = (await api.run('get_questions')) as { result: { id: string; type: string }[] };
  const q = qs.result.find((x) => x.type === 'confirm_extraction')!;
  const r = await api.run('answer_question', { questionId: q.id, answer: 'accept', source: 'human' });
  assert.ok(r.ok);
  assert.equal(api.reviewStatus(panel), 'accepted');
  const after = (await api.run('get_questions')) as { result: { type: string }[] };
  assert.ok(!after.result.some((x) => x.type === 'confirm_extraction'));
});

// Map and ROI panels: get_results, get_state and get_questions on panels without heatmap values.
test('map and ROI panels: results, state and questions work, and a map review goes stale', async () => {
  const project = createProject('map');
  const map = project.panels[0];
  const roi = createPanel('Panel 2', 1, 'roi');
  project.panels.push(roi);
  project.activePanelId = map.id;
  project.source = { page: 1, pageCount: 1, width: 100, height: 100, renderScale: 1 } as typeof project.source;
  let max = 1;
  let kind: ToolKind = 'map';
  const mapResult = () =>
    ({
      rows: 2,
      cols: 2,
      bin: 1,
      xAxis: false,
      yAxis: false,
      stats: { min: 0, max, flagged: 0, clippedLow: 0, clippedHigh: 0, levels: 256 },
      profiles: {},
    }) as unknown as MapResult;
  const roiResult = {
    rows: [{ roi: { id: 'r1', name: 'ROI 1' }, row: null, col: null, outline: [], stats: { mean: 2, max: 3 } }],
    pxArea: null,
    unit: null,
  } as unknown as RoiResult;
  const cache = new Map<string, { key: number; result: PanelResult }>();
  const ws = {
    app: { project, sourceCanvas: {}, pages: new Map(), mode: null },
    zipExtras: [],
    tool: () => ({ kind }),
    setTool: (k: ToolKind) => (kind = k),
    activePanel: () => project.panels.find((p) => p.id === project.activePanelId)!,
    currentPage: () => 1,
    canUndo: () => false,
    canRedo: () => false,
    changed: () => {},
    commit: (fn: (p: Panel) => void) => fn(map),
    resultFor: (p: Panel) => {
      if (p.tool === 'roi') return roiResult;
      const hit = cache.get(p.id);
      if (hit?.key === max) return hit.result;
      const result = mapResult();
      cache.set(p.id, { key: max, result });
      return result;
    },
    reviewStatus: null,
  } as unknown as Workspace;
  const api = createAgentApi(ws);

  const m = (await api.run('get_results')) as { ok: boolean; result: { tool: string; max: number } };
  assert.ok(m.ok, JSON.stringify(m));
  assert.equal(m.result.tool, 'map');
  assert.equal(m.result.max, 1);
  const r = (await api.run('get_results', { panelId: roi.id })) as { ok: boolean; result: { regions: unknown[] } };
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.result.regions.length, 1);
  const st = (await api.run('get_state')) as { ok: boolean; result: StateSnapshot };
  assert.ok(st.ok, JSON.stringify(st));
  assert.equal(st.result.panels.length, 2);
  assert.ok((await api.run('get_questions')).ok);

  assert.ok((await api.run('set_review', { status: 'accepted', panelId: map.id })).ok);
  assert.equal(api.reviewStatus(map), 'accepted');
  max = 2;
  assert.equal(api.reviewStatus(map), 'stale');
});

test('a page or file that could not be shown is an error, not ok', async () => {
  const { api, ws, panel } = setup();
  const { project } = ws.app;
  project.source!.pageCount = 3;
  const second = { ...createPanel('Second', 2, 'heatmap'), id: 'second' };
  project.panels.push(second);
  let shown = 1;
  let works = false;
  Object.assign(ws, {
    currentPage: () => shown,
    goToPage: async (page: number) => {
      if (works) shown = page;
    },
    openFile: async () => works,
  });
  const run = async (name: string, args: Record<string, unknown>) => {
    const r = await api.run(name, args, { state: false });
    return r.ok ? 'ok' : r.error;
  };
  const url = 'data:image/png;base64,AAAA';
  assert.match(await run('go_to_page', { page: 3 }), /Page 3 could not be shown/);
  assert.match(await run('select_panel', { panelId: 'second' }), /Page 2 could not be shown/);
  assert.equal(project.activePanelId, panel.id);
  assert.match(await run('open_url', { url }), /Could not open download\.png/);
  works = true;
  assert.equal(await run('go_to_page', { page: 3 }), 'ok');
  assert.equal(await run('select_panel', { panelId: 'second' }), 'ok');
  assert.equal(project.activePanelId, 'second');
  assert.equal(await run('open_url', { url }), 'ok');
});

test('a later answer about a flagged cell replaces the earlier one', async () => {
  const { api, ws } = setup();
  const result = heatmapResult([0, 1, 2, 3]);
  let flags = 1;
  ws.toast = () => {};
  ws.resultFor = () => {
    result.cells.flat().forEach((c, i) => Object.assign(c, { flagged: i < flags, deltaE: 20 }));
    return { ...result };
  };
  type Q = { id: string; type: string; escalated?: { answer: string } };
  const open = async () =>
    ((await api.run('get_questions')) as { result: Q[] }).result.filter((q) => q.type.startsWith('classify_'));
  const excluded = async () => ((await api.run('get_results')) as { result: { excluded: unknown[] } }).result.excluded;
  const answer = async (questionId: string, a: string, confidence = 1) => {
    const r = await api.run('answer_question', { questionId, answer: a, confidence });
    assert.ok(r.ok, r.ok ? '' : r.error);
  };
  const cell = { row: 0, col: 0 };
  const [q] = await open();
  await answer(q.id, 'exclude');
  assert.deepEqual(await excluded(), [cell]);
  assert.deepEqual(await open(), []);
  await answer(q.id, 'keep');
  assert.deepEqual(await excluded(), []);
  await answer(q.id, 'exclude');
  assert.deepEqual(await excluded(), [cell]);
  // An unsure answer changes nothing, and opens the question again for a person.
  await answer(q.id, 'keep', 0.5);
  assert.deepEqual(await excluded(), [cell]);
  assert.equal((await open())[0].escalated?.answer, 'keep');

  // The same for all flagged cells at once.
  flags = 4;
  const [all] = await open();
  assert.equal(all.type, 'classify_flagged_cells');
  await answer(all.id, 'exclude_all');
  assert.equal((await excluded()).length, 4);
  await answer(all.id, 'keep_all');
  assert.deepEqual(await excluded(), []);

  // A person's answer stays until a person changes it.
  const args = { questionId: all.id, answer: 'exclude_all', confidence: 1 };
  await api.run('answer_question', { ...args, source: 'human' });
  const r = await api.run('answer_question', { ...args, answer: 'keep_all' });
  assert.match(r.ok ? '' : r.error!, /A person has answered/);
  assert.equal((await excluded()).length, 4);
  await api.run('answer_question', { ...args, answer: 'keep_all', source: 'human' });
  assert.deepEqual(await excluded(), []);
});

test('the logs belong to the open project; the file open_url opens starts its own', async () => {
  const { api, ws } = setup();
  const next = { ...createProject('heatmap'), source: { ...ws.app.project.source! } };
  let opens = false;
  ws.openFile = async () => {
    if (opens) ws.app.project = next;
    return opens;
  };
  const actions = () => api.log().actions.map((a) => `${a.action}${a.ok ? '' : ' failed'}`);
  const url = 'data:image/png;base64,AAAA';
  await api.run('set_labels', { rows: ['a', 'b'] });
  await api.run('set_review', { status: 'accepted' });
  await api.run('open_url', { url });
  assert.deepEqual(actions(), ['set_labels', 'set_review', 'open_url failed']);
  assert.equal(api.log().decisions.length, 1);

  opens = true;
  await api.run('open_url', { url });
  await api.run('set_labels', { rows: ['c', 'd'] });
  assert.deepEqual(actions(), ['open_url', 'set_labels']);
  assert.equal(api.log().decisions.length, 0);
  // What the project zip gets.
  const zip = Object.fromEntries(ws.zipExtras[0]().map((f) => [f.path, JSON.parse(f.content as string)]));
  assert.equal(zip['agent/actions.json'].actions.length, 2);
  assert.deepEqual(zip['agent/decisions.json'].decisions, []);
});
