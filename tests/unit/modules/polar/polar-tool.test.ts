// @vitest-environment jsdom
// The Polar tool's selection on a fake workspace: changing the kind drops a mark the new kind does not draw, so
// Delete cannot remove it unseen.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createPanel } from '@/core/project/project.ts';
import { usePolarTool as polarContext } from '@/modules/polar/cards/polar-context.ts';
import { addPolarPoint, addPolarSeries, addSliceBoundary } from '@/modules/polar/polar-edit.ts';
import { setPolarKind } from '@/modules/polar/polar-model.ts';
import { type PolarSelection, setupPolarTool } from '@/modules/polar/polar-tool.ts';
import type { Panel, PolarKind, ToolHooks, Workspace } from '@/shared/types/index.ts';

// A panel that holds both a pie's slices and a scatter's points, as it does after switching back and forth.
function setup(kind: PolarKind) {
  let panel = createPanel('p', 1, 'polar');
  setPolarKind(panel.polar, kind);
  Object.assign(panel.polar, { center: { x: 50, y: 50 }, radius: 40 });
  panel.polar.rings = [{ id: 'g', r0: 0, r1: 40, total: null }];
  for (const a of [0, 1, 2]) addSliceBoundary(null, panel.polar, a);
  addPolarPoint(panel.polar, addPolarSeries(panel.polar).id, { x: 60, y: 50 });
  let hooks!: ToolHooks;
  const changed = () => hooks.reconcile!(panel, false);
  const ws = {
    app: { mode: null, imageData: null, sourceCanvas: {} },
    viewer: { scale: 1 },
    activePanel: () => panel,
    addTool: (t: ToolHooks) => (hooks = t),
    addHotkey: () => {},
    toast: () => {},
    changed,
    commit: (fn: (p: Panel) => unknown) => {
      fn(panel);
      changed();
    },
  } as unknown as Workspace;
  setupPolarTool(ws);
  const { state, select } = polarContext();
  return {
    state,
    select,
    polar: () => panel.polar,
    point: { kind: 'point', id: panel.polar.points[0].id } as PolarSelection,
    slice: (k: 'slice' | 'edge') => ({ kind: k, id: panel.polar.slices[0].id }) as PolarSelection,
    setKind: (to: PolarKind) => ws.commit((p) => setPolarKind(p.polar, to)),
    // What undo does: other panel objects, then changed().
    replace: (p: Panel) => {
      panel = p;
      changed();
    },
    snapshot: () => structuredClone(panel),
    pressDelete: () => hooks.onKey!(new KeyboardEvent('keydown', { key: 'Delete' })),
  };
}

test('switching a scatter to Pie drops the selected point, and Delete leaves it alone', () => {
  const t = setup('polar-scatter');
  t.select(t.point);
  assert.deepEqual(t.state.selected, t.point);
  t.setKind('pie');
  assert.equal(t.state.selected, null);
  t.pressDelete();
  assert.equal(t.polar().points.length, 1);
});

test('switching a pie to a scatter drops the selected boundary or slice', () => {
  for (const kind of ['edge', 'slice'] as const) {
    const t = setup('pie');
    const n = t.polar().slices.length;
    t.select(t.slice(kind));
    assert.deepEqual(t.state.selected, t.slice(kind));
    t.setKind('polar-scatter');
    assert.equal(t.state.selected, null);
    t.pressDelete();
    assert.equal(t.polar().slices.length, n);
  }
});

test('undoing a change of kind drops the selection too', () => {
  const t = setup('pie');
  const before = t.snapshot();
  t.setKind('polar-scatter');
  t.select(t.point);
  t.replace(before);
  assert.equal(t.state.selected, null);
});

test('a selection the kind shows stays, and Delete removes it', () => {
  const scatter = setup('polar-scatter');
  scatter.select(scatter.point);
  scatter.pressDelete();
  assert.equal(scatter.polar().points.length, 0);
  const pie = setup('pie');
  const n = pie.polar().slices.length;
  pie.select(pie.slice('edge'));
  pie.pressDelete();
  assert.equal(pie.polar().slices.length, n - 1);
});
