import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fillRect, fillWedge } from '@tests/helpers/chart-paint.ts';
import { makeImage } from '@tests/helpers/images.ts';
import { test } from 'vitest';
import { angleDiff, normAngle, TAU } from '@/core/imaging/polar/angles.ts';
import { createPolarSettings } from '@/core/project/chart-project.ts';
import {
  addBoundary,
  boundariesOf,
  labelRadius,
  MIN_SLICE,
  moveBoundary,
  orderedSlices,
  polarCoords,
  polarRadialProblem,
  removeBoundary,
  setPieRadius,
  setPolarKind,
  sliceAtAngle,
  sliceMidAngle,
  slicesFromWedges,
  trustedFit,
} from '@/modules/polar/polar-model.ts';
import type { PolarSettings, Rgb, Slice } from '@/shared/types/index.ts';

const DEG = Math.PI / 180;
const GRAY: Rgb = [128, 128, 128];
const colorFor = () => GRAY;
let nextId = 0;
const newId = () => `s${++nextId}`;

// Slices tile the full turn: sorted starts in [0, 2π), each ends where the next starts, sweeps add up to 2π.
function assertTiles(slices: Slice[]) {
  if (!slices.length) return;
  const total = slices.reduce((s, x) => s + x.a1 - x.a0, 0);
  assert.ok(Math.abs(total - TAU) < 1e-9, `total ${total}`);
  slices.forEach((s, i) => {
    assert.ok(s.a0 >= 0 && s.a0 < TAU && s.a1 > s.a0, JSON.stringify(s));
    if (i) assert.ok(s.a0 >= slices[i - 1].a0);
    const next = slices[(i + 1) % slices.length];
    assert.ok(Math.abs(angleDiff(s.a1, next.a0)) < 1e-9, `${s.a1} vs ${next.a0}`);
  });
}

// Slices from boundaries given in degrees.
function build(degs: number[]): Slice[] {
  let s: Slice[] = [];
  for (const d of degs) s = addBoundary(s, 'g', d * DEG, colorFor, newId);
  return s;
}

const near = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('adding boundaries: none → one full slice → splits, refusing ones within 0.5°', () => {
  const one = addBoundary([], 'g', -90 * DEG, colorFor, newId);
  assert.equal(one.length, 1);
  near(one[0].a0, 270 * DEG);
  near(one[0].a1 - one[0].a0, TAU);
  assert.equal(one[0].src, 'user');
  assert.equal(one[0].name, '');
  const two = addBoundary(one, 'g', 0, colorFor, newId);
  assertTiles(two);
  assert.equal(two.length, 2);
  // The part from the old start up to 0 keeps the id; the part after 0 is new.
  const kept = two.find((s) => s.id === one[0].id)!;
  near(kept.a0, 270 * DEG);
  near(kept.a1, TAU);
  assert.equal(addBoundary(two, 'g', 0.3 * DEG, colorFor, newId), two);
  assert.equal(addBoundary(two, 'g', 269.7 * DEG, colorFor, newId), two);
  const three = addBoundary(two, 'g', 100 * DEG, colorFor, newId);
  assertTiles(three);
  assert.deepEqual(
    boundariesOf(three).map((b) => Math.round(b / DEG)),
    [0, 100, 270],
  );
});

test('a slice holds its start edge, not its end edge, also across 0', () => {
  const s = build([300, 30]);
  const wrap = s.find((x) => Math.round(x.a0 / DEG) === 300)!;
  assert.equal(sliceAtAngle(s, 0), wrap);
  assert.equal(sliceAtAngle(s, 300 * DEG), wrap);
  assert.notEqual(sliceAtAngle(s, 30 * DEG), wrap);
  near(sliceMidAngle(wrap), 345 * DEG);
});

test('removing boundaries merges the two slices, keeping the first one, down to none', () => {
  let s = build([0, 90, 200]).map((x) => ({ ...x, rgb: [Math.round(x.a0 / DEG), 0, 0] as Rgb }));
  const first = s.find((x) => Math.round(x.a0 / DEG) === 200)!;
  s = removeBoundary(s, 1 * DEG, colorFor); // nearest boundary 0: 200..360 and 0..90 merge across 0
  assertTiles(s);
  assert.equal(s.length, 2);
  const merged = s.find((x) => x.id === first.id)!;
  near(merged.a0, 200 * DEG);
  near(merged.a1 - merged.a0, 250 * DEG);
  // The larger part (0..90 is smaller than 200..360) gives the color.
  assert.deepEqual(merged.rgb, first.rgb);
  // 300..360 merges with the larger 0..90 after it: 0..90's color.
  const t = build([0, 90, 300]).map((x) => ({ ...x, rgb: [Math.round(x.a0 / DEG), 0, 0] as Rgb }));
  assert.deepEqual(removeBoundary(t, 1 * DEG, colorFor).find((x) => Math.round(x.a0 / DEG) === 300)!.rgb, [0, 0, 0]);
  s = removeBoundary(s, 95 * DEG, colorFor);
  assert.equal(s.length, 1);
  near(s[0].a1 - s[0].a0, TAU);
  assert.deepEqual(removeBoundary(s, 0, colorFor), []);
});

test('moving a boundary keeps the tiling and stops 0.5° inside its neighbours', () => {
  const s = build([0, 90, 180]);
  const moved = moveBoundary(s, 90 * DEG, 120 * DEG, colorFor);
  assertTiles(moved);
  assert.deepEqual(
    boundariesOf(moved).map((b) => Math.round(b / DEG)),
    [0, 120, 180],
  );
  // Past the next boundary: stops just before it.
  const far = boundariesOf(moveBoundary(s, 90 * DEG, 200 * DEG, colorFor));
  near(far[1], 180 * DEG - MIN_SLICE);
  // Backwards past the previous one (nearer to it than to the next): stops just after it.
  const back = boundariesOf(moveBoundary(s, 90 * DEG, -20 * DEG, colorFor));
  near(back[1], MIN_SLICE);
  // Across 0: the boundary at 0 moves to 350°, between 180 and 90.
  const wrap = moveBoundary(s, 0, -10 * DEG, colorFor);
  assertTiles(wrap);
  assert.deepEqual(
    boundariesOf(wrap).map((b) => Math.round(b / DEG)),
    [90, 180, 350],
  );
  const sweeps = wrap.map((x) => Math.round((x.a1 - x.a0) / DEG));
  assert.deepEqual(sweeps, [90, 170, 100]);
  // Two slices: any target works except within 0.5° of the other boundary.
  const pair = build([0, 180]);
  const p = boundariesOf(moveBoundary(pair, 180 * DEG, 359.9 * DEG, colorFor));
  near(p[1], TAU - MIN_SLICE);
  // One full slice turns.
  const one = moveBoundary(build([10]), 10 * DEG, 50 * DEG, colorFor);
  assert.equal(one.length, 1);
  near(one[0].a0, 50 * DEG);
  near(one[0].a1 - one[0].a0, TAU);
});

test('detected wedges become auto slices in start order', () => {
  const s = slicesFromWedges(
    [
      { a0: 4, a1: 0.717 + TAU, rgb: [1, 2, 3] },
      { a0: 0.717, a1: 4, rgb: [4, 5, 6] },
    ],
    'g',
    newId,
  );
  assertTiles(s);
  assert.ok(s.every((x) => x.src === 'auto' && x.ringId === 'g'));
  assert.deepEqual(s[0].rgb, [4, 5, 6]);
});

interface TruthSlice {
  ring: number;
  name: string;
  startDeg: number;
  endDeg: number;
}

// A pie fixture's slices as panel slices (shuffled), with the fixture's zero and direction.
function fixturePie(name: string): { polar: PolarSettings; names: string[] } {
  const truth = JSON.parse(readFileSync(new URL(`../../../fixtures/charts/${name}.json`, import.meta.url), 'utf8'));
  const { zeroDeg, clockwise } = truth.polar;
  const page = (deg: number) => (zeroDeg + (clockwise ? deg : -deg)) * DEG;
  const polar = createPolarSettings();
  polar.zero = zeroDeg * DEG;
  polar.clockwise = clockwise;
  polar.rings = [{ id: 'g', r0: 0, r1: 180, total: null }];
  const slices: Slice[] = truth.polar.slices.map((t: TruthSlice, i: number) => {
    const [a, b] = clockwise ? [page(t.startDeg), page(t.endDeg)] : [page(t.endDeg), page(t.startDeg)];
    const a0 = normAngle(a);
    return { id: `t${i}`, ringId: 'g', a0, a1: a0 + (b - a), rgb: GRAY, name: t.name, printed: null, src: 'user' };
  });
  polar.slices = [...slices.slice(2), ...slices.slice(0, 2)].reverse();
  return { polar, names: truth.polar.slices.map((t: TruthSlice) => t.name) };
}

test('slices come in chart order: from 12 o’clock clockwise, and from 3 o’clock counter-clockwise', () => {
  for (const name of ['pie', 'pie-start-east-ccw']) {
    const { polar, names } = fixturePie(name);
    const rows = orderedSlices(polar);
    assert.deepEqual(
      rows.map((r) => r.name),
      names,
      name,
    );
    assert.deepEqual(
      rows.map((r) => r.index),
      names.map((_, i) => i),
    );
  }
});

test('a slice holding the zero inside comes first; unnamed slices are numbered by row', () => {
  const polar = createPolarSettings(); // 12 o'clock, clockwise
  polar.rings = [{ id: 'g', r0: 0, r1: 1, total: null }];
  polar.slices = build([0, 260, 280]); // 280..360 is at 12 o'clock... 260..280 holds the zero (270)
  const cw = orderedSlices(polar).map((r) => Math.round(r.slice.a0 / DEG));
  assert.deepEqual(cw, [260, 280, 0]);
  assert.deepEqual(
    orderedSlices(polar).map((r) => r.name),
    ['Slice 1', 'Slice 2', 'Slice 3'],
  );
  polar.clockwise = false;
  const ccw = orderedSlices(polar).map((r) => Math.round(r.slice.a0 / DEG));
  assert.deepEqual(ccw, [260, 0, 280]);
  // An edge exactly on the zero: the slice starting there in the chart direction is first. Counter-clockwise
  // that is the slice ending at 270° (30..270), clockwise the one starting there (270..390).
  polar.slices = build([270, 30]);
  assert.equal(Math.round(orderedSlices(polar)[0].slice.a0 / DEG), 30);
  polar.clockwise = true;
  assert.equal(Math.round(orderedSlices(polar)[0].slice.a0 / DEG), 270);
  // A detected edge a fraction of a degree to either side of 12 o'clock still starts row 1 (real pies: the slice
  // ending at 12 o'clock came first when the edge landed 0.3° past it).
  for (const edge of [269.7, 270.3]) {
    polar.slices = build([edge, 30, 150]);
    assert.equal(orderedSlices(polar)[0].slice.a0 / DEG, edge);
  }
  polar.clockwise = false;
  for (const edge of [269.7, 270.3]) {
    polar.slices = build([edge, 30, 150]);
    assert.equal(Math.round(orderedSlices(polar)[0].slice.a1 / DEG) % 360, Math.round(edge));
  }
});

test('setPolarKind applies the kind’s angle defaults, with angle ticks or without', () => {
  const polar = createPolarSettings();
  setPolarKind(polar, 'polar-scatter');
  assert.equal(polar.kind, 'polar-scatter');
  assert.equal(polar.zero, 0);
  assert.equal(polar.clockwise, false);
  setPolarKind(polar, 'pie');
  near(polar.zero, -Math.PI / 2);
  assert.equal(polar.clockwise, true);
  // Two ticks half a turn apart leave the direction to the default: the pie's would mirror the angles.
  polar.angleTicks.push({ id: 'a', x: 1, y: 0, value: 0 }, { id: 'b', x: -1, y: 0, value: 180 });
  setPolarKind(polar, 'polar-scatter');
  assert.equal(polar.kind, 'polar-scatter');
  assert.equal(polar.zero, 0);
  assert.equal(polar.clockwise, false);
  // Back to a pie with scatter ticks left: the pie's own start and direction, so its rows still begin at 12.
  setPolarKind(polar, 'pie');
  near(polar.zero, -Math.PI / 2);
  assert.equal(polar.clockwise, true);
  setPolarKind(polar, 'radar');
  assert.equal(polar.kind, 'radar');
});

test('polarCoords reads angle and radius once both are calibrated', () => {
  const polar = createPolarSettings();
  setPolarKind(polar, 'polar-scatter');
  assert.equal(polarCoords(polar, { x: 1, y: 1 }), null);
  polar.center = { x: 100, y: 100 };
  assert.equal(polarRadialProblem(polar), 'Add at least two radius ticks with numeric values.');
  polar.radial.ticks = [
    { id: 'a', x: 110, y: 100, value: 1 },
    { id: 'b', x: 100, y: 50, value: 5 },
  ];
  assert.equal(polarRadialProblem(polar), null);
  const c = polarCoords(polar, { x: 100, y: 70 })!; // straight up: 90° counter-clockwise from 3 o'clock
  near(c.theta, 90);
  near(c.r, 3);
  polar.radial.ticks[1].x = 90;
  polar.radial.ticks[1].y = 100;
  assert.equal(polarRadialProblem(polar), 'Radius ticks must be at different distances from the center.');
});

test('trustedFit takes a clean fit near the click and refuses one that jumped or fits badly', () => {
  const click = { x: 100, y: 100 };
  assert.equal(trustedFit(click, null), false);
  assert.equal(trustedFit(click, { center: { x: 104, y: 98 }, r: 180, residual: 0.1 }), true);
  // Measured on the fixtures: clicks far from the middle moved the center 41–135 px with residuals 7–20 px.
  assert.equal(trustedFit(click, { center: { x: 141, y: 100 }, r: 148.5, residual: 15.2 }), false);
  assert.equal(trustedFit(click, { center: { x: 100, y: 234.7 }, r: 52.2, residual: 6.67 }), false);
  // Clean, but far from the click (more than a quarter of the radius).
  assert.equal(trustedFit(click, { center: { x: 150, y: 100 }, r: 180, residual: 0.1 }), false);
  // A small pie may have a residual up to 1.5 px.
  assert.equal(trustedFit(click, { center: { x: 101, y: 100 }, r: 30, residual: 1.2 }), true);
});

test('setPieRadius keeps the hole inside the edge and follows the edge in polar.radius', () => {
  const polar = createPolarSettings();
  setPieRadius(polar, 'outer', 100);
  assert.equal(polar.radius, 0); // no ring yet
  polar.rings = [{ id: 'g', r0: 40, r1: 100, total: null }];
  setPieRadius(polar, 'outer', 120);
  assert.deepEqual([polar.rings[0].r0, polar.rings[0].r1, polar.radius], [40, 120, 120]);
  setPieRadius(polar, 'outer', 10);
  assert.deepEqual([polar.rings[0].r1, polar.radius], [42, 42]);
  setPieRadius(polar, 'hole', 50);
  assert.equal(polar.rings[0].r0, 40);
  setPieRadius(polar, 'hole', -5);
  assert.equal(polar.rings[0].r0, 0);
  setPieRadius(polar, 'hole', Number.NaN);
  assert.equal(polar.rings[0].r0, 0);
});

test('labelRadius: a slice number moves inward past a label printed in the slice, and keeps 88% without room', () => {
  const img = makeImage(300, 300);
  const c = { x: 150, y: 150 };
  const red: Rgb = [200, 40, 40];
  fillWedge(img, c, 0, 100, -Math.PI / 4, Math.PI / 4, red);
  const half = { w: 6, h: 5 };
  assert.equal(labelRadius(img, c, 0, { r0: 0, r1: 100 }, red, half), 85);
  // A white label across 80–90% of the radius on the slice's middle.
  fillRect(img, { x0: 230, y0: 145, x1: 241, y1: 156 }, [255, 255, 255]);
  assert.equal(labelRadius(img, c, 0, { r0: 0, r1: 100 }, red, half), 72);
  // Another slice's color at that angle: no plain spot.
  assert.equal(labelRadius(img, c, Math.PI, { r0: 0, r1: 100 }, red, half), 88);
  assert.equal(labelRadius(null, c, 0, { r0: 0, r1: 100 }, red, half), 88);
});
