// @vitest-environment jsdom
// The profile plot on a recording canvas context.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { rectCorners } from '@/core/imaging/grid.ts';
import { createAxisTick, createPanel, createProfile } from '@/core/project/project.ts';
import { createProfilePlot } from '@/modules/map/cards/profile-plot.ts';
import type { MapToolCore } from '@/modules/map/map-tool.ts';
import type { ProfileSample } from '@/shared/types/index.ts';

test('a profile across an axis break is drawn on both sides of the gap', () => {
  const calls: [string, number, number][] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (t, k: string) =>
      t[k] ??
      ((...a: unknown[]) => (k === 'moveTo' || k === 'lineTo' ? calls.push([k, a[0] as number, a[1] as number]) : 0)),
  });
  const canvas = document.createElement('canvas');
  canvas.getContext = (() => ctx) as never;
  const panel = createPanel('m', 1, 'map');
  panel.grid.corners = rectCorners({ x: 0, y: 0 }, { x: 100, y: 100 });
  panel.map.x.ticks = [createAxisTick({ x: 0, y: 0 }, 0), createAxisTick({ x: 100, y: 0 }, 10)];
  const profile = createProfile({ x: 0, y: 50 }, { x: 100, y: 50 });
  // No coordinate in the gap (samples 4 and 5 of 10).
  const samples = Array.from({ length: 10 }, (_, i) => ({
    d: i,
    len: null,
    x: i === 4 || i === 5 ? Number.NaN : i,
    y: null,
    value: i,
  })) as unknown as ProfileSample[];
  const plot = createProfilePlot({
    ws: { viewer: {} },
    state: { trace: null, plotLimits: new Map() },
  } as unknown as MapToolCore);
  plot.attach(canvas);
  plot.drawProfiles(panel, [{ profile, samples, divisor: 1, color: '#000' }]);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['moveTo', 'lineTo', 'lineTo', 'lineTo', 'moveTo', 'lineTo', 'lineTo', 'lineTo'],
  );
  assert.ok(calls.flat().every((v) => typeof v === 'string' || Number.isFinite(v)));
});
