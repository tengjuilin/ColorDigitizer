// The canvas helpers that draw many polygons at once: polygonsPath must give the very path that one addPolygon after
// the other gives (Chrome's canvas is not here, so a fake Path2D records the calls), and createViewCache must build
// again whenever something its paths depend on changes.
import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { addPolygon, createViewCache, polygonsPath } from '@/core/workspace/draw.ts';
import type { Point, ViewerApi } from '@/shared/types/index.ts';

class FakePath {
  calls: (string | number)[][] = [];
  moveTo(x: number, y: number) {
    this.calls.push(['M', x, y]);
  }
  lineTo(x: number, y: number) {
    this.calls.push(['L', x, y]);
  }
  closePath() {
    this.calls.push(['Z']);
  }
  addPath(p: FakePath) {
    this.calls.push(...p.calls);
  }
}
vi.stubGlobal('Path2D', FakePath);

const view = (scale = 1.7, ox = 12.3, oy = -4.5) =>
  ({ scale, ox, oy, toScreen: (p: Point) => ({ x: p.x * scale + ox, y: p.y * scale + oy }) }) as ViewerApi;
const calls = (p: Path2D) => (p as unknown as FakePath).calls;

test('polygonsPath joins the polygons in order into the path addPolygon draws', () => {
  const v = view();
  for (const n of [0, 1, 15, 16, 17, 100]) {
    const polygons = Array.from({ length: n }, (_, i) =>
      Array.from({ length: 3 + (i % 4) }, (_, k) => ({ x: i * 10 + Math.cos(k), y: i + Math.sin(k) })),
    );
    const one = new Path2D();
    for (const pts of polygons) addPolygon(one, v, pts);
    assert.deepEqual(calls(polygonsPath(v, polygons, (pts) => pts)), calls(one), `${n} polygons`);
  }
});

test('createViewCache builds again when the view, the key or the owner changes, and only then', () => {
  const kept = createViewCache<object, number>();
  let built = 0;
  const build = () => ++built;
  const a = {};
  assert.equal(kept(view(), a, 'k', build), 1);
  assert.equal(kept(view(), a, 'k', build), 1);
  assert.equal(kept(view(1.8), a, 'k', build), 2);
  assert.equal(kept(view(1.8, 13), a, 'k', build), 3);
  assert.equal(kept(view(1.8, 13, 0), a, 'k', build), 4);
  assert.equal(kept(view(1.8, 13, 0), a, 'other', build), 5);
  assert.equal(kept(view(1.8, 13, 0), {}, 'other', build), 6);
  assert.equal(kept(view(1.8, 13, 0), a, 'other', build), 5);
});
