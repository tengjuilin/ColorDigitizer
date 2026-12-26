// @vitest-environment jsdom
// The decision tools against a fake workspace, API and decision model: only what needs no figure.
import assert from 'node:assert/strict';
import { fakeWorkspace } from '@tests/helpers/chart-harness.ts';
import { cmap, makeImage, setPixel, VIRIDISH } from '@tests/helpers/images.ts';
import { test } from 'vitest';
import { createProject } from '@/core/project/project.ts';
import { createDecisionTools } from '@/modules/agent/decision-tools.ts';
import { newUsage } from '@/modules/agent/run-messages.ts';
import { extractPanel } from '@/modules/heatmap/sampling.ts';
import type { Box, ColorDigitizerApi, DecideFn, Panel, Workspace } from '@/shared/types/index.ts';

function setup() {
  const project = createProject('heatmap');
  const panel = project.panels[0];
  project.activePanelId = panel.id;
  const page = {
    canvas: { width: 1000, height: 800 },
    imageData: { width: 1, height: 1, data: new Uint8ClampedArray(4) },
  };
  const ws = {
    app: { project, pages: new Map([[1, page]]) },
    currentPage: () => 1,
    activePanel: () => panel,
    pagePanels: () => project.panels,
  } as unknown as Workspace;
  const asked: string[] = [];
  const decide: DecideFn = async ({ questions }) => {
    asked.push(Object.keys(questions).join(','));
    return { answers: { present: { noul: 1 }, cells: { box: { left: 0.1, top: 0.1, right: 0.5, bottom: 0.5 } } } };
  };
  const renderView = async () => ({ dataUrl: 'data:', frame: { x0: 0, y0: 0, scale: 1, width: 1000, height: 800 } });
  const api = { run: async () => ({ ok: true, result: null }) } as unknown as ColorDigitizerApi;
  const tools = createDecisionTools(ws, api, { renderView, decide, usage: newUsage() });
  return { tools, asked, panel, page };
}

const locate = (description: string) => ({ name: 'locate_heatmap', args: { name: description, description } });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('prefetch asks for each locate of a turn once, and drops boxes of locates that never ran', async () => {
  const { tools, asked } = setup();
  tools.prefetch([locate('Fig 1a'), locate('Fig 1b')]);
  await settle();
  // Page box then crop box for each heatmap.
  assert.deepEqual(asked.sort(), ['cells', 'cells', 'present,cells', 'present,cells']);
  // The next turn locates the same heatmaps again (the first locates failed
  // before using their boxes): it asks afresh instead of reusing them.
  asked.length = 0;
  tools.prefetch([locate('Fig 1a'), locate('Fig 1b')]);
  await settle();
  assert.equal(asked.length, 4);
  // One locate, a page change or a box: no prefetch.
  asked.length = 0;
  tools.prefetch([locate('Fig 1a')]);
  tools.prefetch([locate('Fig 1a'), { name: 'go_to_page', args: { page: 2 } }, locate('Fig 1b')]);
  await settle();
  assert.equal(asked.length, 0);
});

test('boxes prefetched before a re-render are asked again', async () => {
  const { tools, asked, page } = setup();
  Object.assign(page, { scale: 1 });
  tools.prefetch([locate('Fig 1a'), locate('Fig 1b')]);
  await settle();
  asked.length = 0;
  Object.assign(page, { scale: 2 });
  await tools.call('locate_heatmap', locate('Fig 1a').args).catch(() => {});
  assert.deepEqual(asked.slice(0, 2), ['present,cells', 'cells']);
});

test('set_ticks with box numbers needs numbered boxes (none before a colorbar is located)', async () => {
  const { tools, panel } = setup();
  panel.colorbar.start = { x: 10, y: 100 };
  panel.colorbar.end = { x: 10, y: 0 };
  const r = await tools
    .call('set_ticks', {
      ticks: [
        { mark: 1, value: 0 },
        { mark: 2, value: 1 },
      ],
    })
    .catch((e: Error) => ({ ok: false, error: e.message }));
  assert.equal(r.ok, false);
  assert.match(String(r.error), /no numbered boxes/);
});

// Two 6 × 6 heatmaps; only the first has a colorbar.
function twoHeatmaps() {
  const at = (t: number) => cmap(VIRIDISH, t);
  const img = makeImage(900, 400);
  for (const left of [40, 600])
    for (let y = 40; y < 220; y++)
      for (let x = left; x < left + 180; x++) {
        const [row, col] = [Math.floor((y - 40) / 30), Math.floor((x - left) / 30)];
        setPixel(img, x, y, at(((row * 7 + col * 3) % 10) / 10));
      }
  for (let y = 40; y < 220; y++) for (let x = 240; x < 255; x++) setPixel(img, x, y, at(1 - (y - 40) / 180));
  return img;
}

test('a panel located on another heatmap does not keep the colorbar of the old one', async () => {
  const { ws, project, api } = fakeWorkspace(twoHeatmaps(), 'heatmap');
  let tick = 0;
  Object.assign(ws, {
    pagePanels: () => project.panels,
    resultFor: (p: Panel) => extractPanel(ws.app.pages.get(1)!.imageData, p),
    zoomToPoints: () => {},
    newTickId: () => `t${++tick}`,
  });
  const panel = project.panels[0];
  const noBar: DecideFn = async () => ({ answers: { side: { choice: 'none', confidence: 1 } } });
  const renderView = async () => ({ dataUrl: 'data:', frame: { x0: 0, y0: 0, scale: 1, width: 900, height: 400 } });
  const tools = createDecisionTools(ws, api, { renderView, decide: noBar, usage: newUsage() });
  const locateAt = (box: Box) =>
    tools.call('locate_heatmap', { name: 'Fig 1a', description: 'the heatmap', panelId: panel.id, box });
  const first = { x0: 38, y0: 38, x1: 222, y1: 222 };
  assert.equal((await locateAt(first)).ok, true);
  await api.run('set_colorbar', { start: { x: 247, y: 220 }, end: { x: 247, y: 40 }, snap: false });
  await tools.call('set_ticks', {
    ticks: [
      { t: 0, value: 10 },
      { t: 1, value: 0 },
    ],
  });
  assert.equal((ws.resultFor(panel) as { error?: string }).error, undefined, 'calibrated');

  // Located again at the same place, it keeps its calibration.
  await locateAt(first);
  assert.equal(panel.colorbar.ticks.length, 2);

  const r = await locateAt({ x0: 598, y0: 38, x1: 782, y1: 222 });
  assert.equal(Math.round(panel.grid.corners![0].x), 600);
  assert.equal(panel.colorbar.start, null);
  assert.ok((ws.resultFor(panel) as { error?: string }).error, 'no values without a new calibration');
  assert.match(String(r.result), /old colorbar and ticks were removed/);
});
