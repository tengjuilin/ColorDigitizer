// @vitest-environment jsdom
// Undo and redo across tools and pages, on the real workspace (setTool, page flips) with stub tools and pages.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, vi } from 'vitest';
import { createPanel } from '@/core/project/project.ts';
import { createWorkspace } from '@/core/workspace/workspace.ts';
import type { PageImage, SourceInfo, ToolHooks, ToolKind } from '@/shared/types/index.ts';

// jsdom has no canvas and no ResizeObserver: drawing goes nowhere.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
  },
);
const context = new Proxy({}, { get: () => () => {}, set: () => true });
HTMLCanvasElement.prototype.getContext = (() => context) as unknown as HTMLCanvasElement['getContext'];

const page = () => {
  const canvas = document.createElement('canvas');
  return { canvas, imageData: { width: 300, height: 150, data: [] }, scale: 1 } as unknown as PageImage;
};

/** Heatmap h1, h2 on page 1 (h2 active) and plot p1, p2 on page 2, all with work in them. */
function setup() {
  document.documentElement.innerHTML = readFileSync('extract.html', 'utf8');
  const ws = createWorkspace(() => {});
  for (const kind of ['heatmap', 'plot'] as ToolKind[])
    ws.addTool({ kind, computeResult: () => ({ error: 'stub' }) } as unknown as ToolHooks);
  const { app } = ws;
  const panel = (name: string, n: number, tool: ToolKind) => createPanel(name, n, tool);
  const [h1, h2] = [panel('h1', 1, 'heatmap'), panel('h2', 1, 'heatmap')];
  const [p1, p2] = [panel('p1', 2, 'plot'), panel('p2', 2, 'plot')];
  app.pages = new Map([
    [1, page()],
    [2, page()],
  ]);
  app.sourceCanvas = app.pages.get(1)!.canvas;
  app.project = {
    name: 'test',
    source: { fileName: 'a.pdf', page: 1, pageCount: 2, renderScale: 1, pageScale: 1 } as SourceInfo,
    panels: [h1, h2, p1, p2],
    activePanelId: h2.id,
  };
  ws.setTool('heatmap');
  app.project.activePanelId = h2.id;
  const go = async (kind: ToolKind, n: number, id: string) => {
    ws.setTool(kind);
    await ws.goToPage(n);
    app.project.activePanelId = id;
    ws.changed();
  };
  // The pages are rendered already, so flips need no timer: all are done when one fires.
  const settled = () => new Promise((done) => setTimeout(done));
  const where = () => [ws.tool().kind, ws.currentPage(), app.project.activePanelId, ws.activePanel().name];
  return { ws, app, h1, h2, p1, p2, go, settled, where };
}

test('undo and redo across a tool and a page select the panel that was changed', async () => {
  const { ws, h1, h2, p2, go, settled, where } = setup();
  ws.commit((p) => (p.grid.rows = 9));
  await go('plot', 2, p2.id);
  ws.commit((p) => (p.plot.categoryCount = 3));
  await go('heatmap', 1, h1.id);

  ws.undo();
  await settled();
  assert.deepEqual(where(), ['plot', 2, p2.id, 'p2']);
  assert.equal(ws.activePanel().plot.categoryCount, null);
  ws.undo();
  await settled();
  assert.deepEqual(where(), ['heatmap', 1, h2.id, 'h2']);
  assert.equal(ws.activePanel().grid.rows, 4);
  ws.redo();
  await settled();
  assert.deepEqual(where(), ['heatmap', 1, h2.id, 'h2']);
  ws.redo();
  await settled();
  assert.deepEqual(where(), ['plot', 2, p2.id, 'p2']);
  assert.equal(ws.activePanel().plot.categoryCount, 3);
  // No placeholder panel is left on the pages passed through.
  assert.equal(ws.app.project.panels.length, 4);
});

test('a second undo before the first page flip is done ends on its own page and panel', async () => {
  const { ws, h1, h2, p2, go, settled, where } = setup();
  ws.commit((p) => (p.grid.rows = 9));
  await go('plot', 2, p2.id);
  ws.commit((p) => (p.plot.categoryCount = 3));
  await go('heatmap', 1, h1.id);

  ws.undo();
  ws.undo();
  await settled();
  assert.deepEqual(where(), ['heatmap', 1, h2.id, 'h2']);
  assert.equal(ws.activePanel().grid.rows, 4);
});

test('pages looked at long ago are dropped, but not those with panels, in the undo history, or without a PDF', async () => {
  const { ws, app, h1, h2, p1, p2 } = setup();
  const pages = () => [...app.pages.keys()];
  const flip = async (...to: number[]) => {
    for (const n of to) await ws.goToPage(n);
  };
  const reset = () => (app.pages = new Map([1, 2, 3, 4, 5, 6, 7].map((n) => [n, page()])));
  app.project.source!.pageCount = 7;
  reset();
  await flip(3, 4, 5, 6, 7);
  assert.equal(pages().length, 7); // a project zip without its PDF: nothing could render them again

  app.pdfDoc = {} as typeof app.pdfDoc;
  await flip(6, 5);
  assert.deepEqual(pages(), [1, 2, 7, 6, 5]);

  // The panels of page 2 deleted: undo can still bring them back.
  reset();
  ws.pushHistory();
  app.project.panels = app.project.panels.filter((p) => p !== p1 && p !== p2);
  await flip(6, 7);
  assert.deepEqual(pages(), [1, 2, 5, 6, 7]);
  app.history = [];
  await flip(6);
  assert.deepEqual(pages(), [1, 5, 7, 6]);
  assert.ok(app.project.panels.includes(h1) && app.project.panels.includes(h2));
});
