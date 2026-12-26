import assert from 'node:assert/strict';
import { fillWedge } from '@tests/helpers/chart-paint.ts';
import { makeImage } from '@tests/helpers/images.ts';
import { test } from 'vitest';
import { TAU } from '@/core/imaging/polar/angles.ts';
import { createPolarSettings } from '@/core/project/chart-project.ts';
import {
  addPolarPoint,
  addPolarSeries,
  addPolarTick,
  addSliceBoundary,
  detectSlices,
  fitPieCircle,
  nameSlices,
  removeSliceBoundary,
  setCircle,
  setRingTotal,
} from '@/modules/polar/polar-edit.ts';
import { orderedSlices, setPolarKind } from '@/modules/polar/polar-model.ts';
import type { Rgb } from '@/shared/types/index.ts';

const COLORS: Rgb[] = [
  [31, 119, 180],
  [255, 127, 14],
  [44, 160, 44],
];

function pie() {
  const img = makeImage(300, 300);
  const c = { x: 150, y: 150 };
  let a = -Math.PI / 2;
  [0.5, 0.3, 0.2].forEach((s, i) => {
    fillWedge(img, c, 0, 120, a, a + s * TAU, COLORS[i]);
    a += s * TAU;
  });
  return { img, c };
}

test('fitPieCircle snaps a near click; setCircle makes the ring; Detect slices fills it', () => {
  const { img } = pie();
  const fit = fitPieCircle(img, { x: 160, y: 145 });
  assert.ok(fit);
  assert.equal(fit.how, 'snapped');
  assert.ok(Math.abs(fit.center.x - 150) < 1.5 && Math.abs(fit.r - 120) < 1.5);
  const polar = createPolarSettings();
  setPolarKind(polar, 'pie');
  setCircle(polar, fit.center, fit.r, fit.rIn);
  assert.equal(polar.rings.length, 1);
  assert.equal(detectSlices(img, polar), 3);
  const ids = orderedSlices(polar).map((o) => o.slice.id);
  nameSlices(polar, ids, ['A', 'B', null], [50, 30, 20]);
  assert.deepEqual(
    orderedSlices(polar).map((o) => [o.slice.name, o.slice.printed]),
    [
      ['A', 50],
      ['B', 30],
      [orderedSlices(polar)[2].slice.name, 20],
    ],
  );
  setRingTotal(polar, 10);
  assert.equal(polar.rings[0].total, 10);
  assert.ok(addSliceBoundary(img, polar, 0));
  assert.equal(polar.slices.length, 4);
  removeSliceBoundary(img, polar, 0);
  assert.equal(polar.slices.length, 3);
});

test('fitPieCircle with an edge click; exact keeps the clicks', () => {
  const { img } = pie();
  const fit = fitPieCircle(img, { x: 150, y: 150 }, { edge: { x: 270, y: 150 } });
  assert.ok(fit && fit.how === 'edge');
  const exact = fitPieCircle(img, { x: 151, y: 150 }, { edge: { x: 260, y: 150 }, exact: true });
  assert.deepEqual(exact, { center: { x: 151, y: 150 }, r: 109, rIn: 0, how: 'clicks' });
  assert.equal(fitPieCircle(img, { x: 150, y: 150 }, { exact: true }), null);
});

test('polar ticks, series and points', () => {
  const polar = createPolarSettings();
  addPolarTick(polar, 'radial', { x: 1, y: 1 }, { value: 0 });
  addPolarTick(polar, 'radial', { x: 2, y: 1 }, { value: 1 });
  addPolarTick(polar, 'radial', { x: 3, y: 1 }, { restart: true });
  assert.equal(polar.radial.ticks.length, 1);
  const s = addPolarSeries(polar);
  assert.equal(s.name, 'Series 1');
  addPolarPoint(polar, s.id, { x: 5, y: 5 });
  assert.equal(polar.points[0].seriesId, s.id);
});
