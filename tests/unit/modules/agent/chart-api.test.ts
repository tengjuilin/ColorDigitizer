// @vitest-environment jsdom
// The Plot and Polar actions of the agent API on chart fixtures (real pixels, known truth): a fake workspace
// holds one panel per test; the actions snap rough points and the results come back as the tools compute them.
import assert from 'node:assert/strict';
import { loadChartFixture } from '@tests/helpers/chart-fixtures.ts';
import { test } from 'vitest';
import { createPanel, createProject } from '@/core/project/project.ts';
import { createAgentApi } from '@/modules/agent/api.ts';
import { plotResult } from '@/modules/plot/plot-model.ts';
import { polarResult } from '@/modules/polar/polar-result.ts';
import type { Panel, PixelImage, PlotResult, PolarResult, ToolKind, Workspace } from '@/shared/types/index.ts';

interface Tick {
  pos: { x: number; y: number };
  value: number;
}

function setup(tool: ToolKind, img: PixelImage) {
  const project = createProject(tool);
  const panel: Panel = createPanel('P', 1, tool);
  project.panels = [panel];
  project.activePanelId = panel.id;
  project.source = {
    page: 1,
    pageCount: 1,
    width: img.width,
    height: img.height,
    renderScale: 1,
  } as typeof project.source;
  const ws = {
    app: { project, sourceCanvas: {}, pages: new Map([[1, { imageData: img }]]), mode: null },
    settings: { agent: { snap: true } },
    zipExtras: [],
    tool: () => ({ kind: tool }),
    activePanel: () => panel,
    currentPage: () => 1,
    canUndo: () => false,
    canRedo: () => false,
    changed: () => {},
    commit: (fn: (p: Panel) => void) => fn(panel),
    resultFor: (p: Panel) => (p.tool === 'plot' ? plotResult(p) : polarResult(p)),
    reviewStatus: null,
  } as unknown as Workspace;
  return { api: createAgentApi(ws), panel };
}

const run = async (api: ReturnType<typeof createAgentApi>, name: string, args: object) => {
  const r = await api.run(name, args as Record<string, unknown>, { state: false });
  assert.ok(r.ok, `${name}: ${r.ok ? '' : r.error}`);
  return r.result as Record<string, unknown>;
};

test('bar-simple: rough ticks and bar tops snap; values match the truth', async () => {
  const { img, truth } = loadChartFixture<{
    axes: { y: { ticks: Tick[] } };
    bars: { value: number; rect: { x0: number; x1: number; y0: number } }[];
  }>('bar-simple');
  const { api, panel } = setup('plot', img);
  await run(api, 'set_plot_kind', { kind: 'bar' });
  const t = truth.axes.y.ticks;
  const lo = t[0];
  const hi = t[t.length - 1];
  // Ticks a few px off where the mark meets the axis line.
  await run(api, 'set_plot_axis', {
    axis: 'value',
    ticks: [
      { at: { x: lo.pos.x + 2, y: lo.pos.y - 3 }, value: lo.value },
      { at: { x: hi.pos.x - 2, y: hi.pos.y + 3 }, value: hi.value },
    ],
  });
  const { seriesId } = (await run(api, 'add_series', { name: 'Mean' })) as { seriesId: string };
  const pts = truth.bars.map((b) => ({ x: (b.rect.x0 + b.rect.x1) / 2 + 4, y: b.rect.y0 + 4 }));
  await run(api, 'add_points', { seriesId, points: pts });
  const r = plotResult(panel) as PlotResult;
  const range = hi.value - lo.value;
  const err = Math.max(...r.points.map((p, i) => Math.abs(p.value! - truth.bars[i].value) / range));
  assert.ok(err < 0.002, `max error ${(err * 100).toFixed(3)}% of the axis range`);
  const check = (await run(api, 'check_chart', {})) as { ok: boolean };
  assert.ok(check.ok);
});

test('pie: a rough center snaps, slices are detected, names and printed percents check', async () => {
  const { img, truth } = loadChartFixture<{
    polar: { center: { x: number; y: number }; slices: { percent: number }[] };
  }>('pie');
  const { api, panel } = setup('polar', img);
  await run(api, 'set_polar_kind', { kind: 'pie' });
  const c = truth.polar.center;
  const res = (await run(api, 'set_polar_center', { at: { x: c.x + 6, y: c.y - 4 } })) as { how: string };
  assert.equal(res.how, 'snapped');
  const det = (await run(api, 'detect_slices', {})) as { slices: { percent: number }[] };
  assert.equal(det.slices.length, truth.polar.slices.length);
  det.slices.forEach((s, i) => assert.ok(Math.abs(s.percent - truth.polar.slices[i].percent) < 0.1));
  const names = det.slices.map((_, i) => `S${i + 1}`);
  await run(api, 'name_slices', { names });
  const r = polarResult(panel) as PolarResult;
  assert.deepEqual(
    r.slices.map((s) => s.name),
    names,
  );
  const bad = await api.run('name_slices', { names: ['x'] }, { state: false });
  assert.ok(!bad.ok);
});

test('chart actions refuse the wrong panel tool, and bad arguments', async () => {
  const { img } = loadChartFixture('bar-simple');
  const { api } = setup('plot', img);
  assert.ok(!(await api.run('detect_slices', {})).ok);
  assert.ok(!(await api.run('set_plot_axis', { axis: 'x', ticks: [] })).ok);
  assert.ok(!(await api.run('add_series', { name: 'a', color: [1, 2, 3], colorAt: { x: 1, y: 1 } })).ok);
});
