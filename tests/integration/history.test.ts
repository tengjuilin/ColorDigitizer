// @vitest-environment jsdom
// Undo and redo on a minimal workspace context, and the undo steps of an agent tool through the real API.
import assert from 'node:assert/strict';
import { fakeWorkspace } from '@tests/helpers/chart-harness.ts';
import { makeImage } from '@tests/helpers/images.ts';
import { test } from 'vitest';
import { rectCorners } from '@/core/imaging/grid.ts';
import { setupWorkspaceHistory } from '@/core/workspace/history.ts';
import { createDecisionTools } from '@/modules/agent/decision-tools.ts';
import { newUsage } from '@/modules/agent/run-messages.ts';
import type { WorkspaceContext } from '@/shared/types/index.ts';

function setup() {
  const { ws, api } = fakeWorkspace(makeImage(100, 100), 'heatmap');
  const { app } = ws;
  Object.assign(app, { history: [], future: [], drag: null });
  const button = document.createElement('button');
  const w = {
    app,
    $: () => button,
    tool: ws.tool,
    currentPage: ws.currentPage,
    activePanel: ws.activePanel,
    ensurePagePanel: () => {},
    changed: () => {},
  } as unknown as WorkspaceContext;
  const history = setupWorkspaceHistory(w);
  let tick = 0;
  Object.assign(ws, history, {
    pagePanels: () => app.project.panels,
    resultFor: () => ({ error: 'not calibrated' }),
    newTickId: () => `t${++tick}`,
  });
  const renderView = async () => ({ dataUrl: 'data:', frame: { x0: 0, y0: 0, scale: 1, width: 100, height: 100 } });
  const tools = createDecisionTools(ws, api, {
    renderView,
    decide: async () => ({ answers: {} }),
    usage: newUsage(),
  });
  return { ws, app, history, tools, values: () => ws.activePanel().colorbar.ticks.map((k) => k.value) };
}

const ticks = (a: number, b: number) => ({
  ticks: [
    { t: 0, value: a },
    { t: 1, value: b },
  ],
  scale: 'linear',
});

test('one agent tool call is one undo step', async () => {
  const { history, tools, values, app } = setup();
  history.commit((p) => {
    p.grid.corners = rectCorners({ x: 5, y: 10 }, { x: 40, y: 90 });
    Object.assign(p.colorbar, { start: { x: 50, y: 10 }, end: { x: 50, y: 90 } });
  });
  await tools.call('set_ticks', ticks(0, 1));
  await tools.call('set_ticks', ticks(0, 100));
  assert.deepEqual(values(), [0, 100]);
  assert.equal(app.history.length, 3);
  history.undo();
  assert.deepEqual(values(), [0, 1]);
  history.undo();
  assert.deepEqual(values(), []);
  history.redo();
  history.redo();
  assert.deepEqual(values(), [0, 100]);
  // The user's next change is a step of its own.
  history.commit((p) => (p.name = 'mine'));
  history.undo();
  assert.deepEqual(values(), [0, 100]);
});

test("the user's change during a tool call keeps its own undo step", () => {
  const { history, app, ws } = setup();
  const step = {};
  const agent = (name: string) => {
    app.undoStep = step;
    history.commit((p) => (p.name = name));
    app.undoStep = null;
  };
  const start = ws.activePanel().name;
  agent('a1');
  agent('a2');
  history.commit((p) => (p.name = 'user'));
  agent('a3');
  agent('a4');
  const names: string[] = [];
  for (let i = 0; i < 3; i++) {
    history.undo();
    names.push(ws.activePanel().name);
  }
  assert.deepEqual(names, ['user', 'a2', start]);
});
