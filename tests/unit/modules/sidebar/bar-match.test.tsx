// @vitest-environment jsdom
// The colormap library is decoded in idle time while the bar settles: the match still comes from its own timer,
// with the same answer however far the decoding got.
import assert from 'node:assert/strict';
import { act, cleanup, renderHook } from '@testing-library/react';
import { cmapData, colormapSamples, suggestColormap } from 'colormeris';
import { afterEach, test, vi } from 'vitest';
import { createProject } from '@/core/project/project.ts';
import { useBarMatch } from '@/modules/sidebar/bar-match.tsx';
import type { WorkspaceContext } from '@/shared/types/index.ts';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('idle time decodes the library in steps, and the match keeps its moment and its answer', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const idle: IdleRequestCallback[] = [];
  vi.stubGlobal('requestIdleCallback', (fn: IdleRequestCallback) => idle.push(fn));
  // A page with a magma bar from top to bottom, one color per row.
  const colors = colormapSamples({ name: 'magma', reversed: false }, 200)!;
  const data = new Uint8ClampedArray(20 * 200 * 4).fill(255);
  colors.forEach((c, y) => {
    for (let x = 0; x < 20; x++) data.set(c.rgb.map(Math.round), (y * 20 + x) * 4);
  });
  const project = createProject('heatmap');
  const panel = project.panels[0];
  Object.assign(panel.colorbar, { start: { x: 10, y: 0.5 }, end: { x: 10, y: 199.5 }, halfWidth: 2 });
  const imageData = { data, width: 20, height: 200 };
  const w = { app: { project, pages: new Map([[panel.page, { imageData }]]) } } as unknown as WorkspaceContext;
  const { result } = renderHook(() => useBarMatch(w, panel));
  assert.equal(idle.length, 1);
  const idleMoment = () => idle.shift()!({ didTimeout: false, timeRemaining: () => 10 });
  // Three idle moments, then the bar has settled.
  for (let i = 0; i < 3; i++) {
    idleMoment();
    assert.equal(idle.length, 1);
    assert.equal(result.current, null);
  }
  act(() => void vi.advanceTimersByTime(249));
  assert.equal(result.current, null);
  act(() => void vi.advanceTimersByTime(1));
  assert.equal(result.current!.name, 'magma');
  assert.equal(result.current!.level, 'exact');
  // The rest of the steps come to an end.
  let steps = 3;
  for (; idle.length; steps++) idleMoment();
  assert.ok(steps > 3 && steps < cmapData.maps.length);
  assert.deepEqual(result.current!.same, suggestColormap(colors.map((c) => c.rgb))!.same);
});
