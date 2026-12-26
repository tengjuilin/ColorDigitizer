// @vitest-environment jsdom
// The viewer's pointer handlers: the first pointer down owns the gesture until it ends.
import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { Viewer } from '@/core/workspace/viewer.ts';
import type { Handle, Point, ViewerCallbacks } from '@/shared/types/index.ts';

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
  },
);
vi.stubGlobal('requestAnimationFrame', () => 0); // nothing is drawn

const handle: Handle = { kind: 'corner', i: 0 };

/** A viewer at scale 1 whose callbacks log; `hit` says whether a press lands on a handle, `draws` on a drawing tool. */
function setup({ hit = false, draws = false } = {}) {
  const log: string[] = [];
  const at = (p: Point) => `${p.x},${p.y}`;
  const callbacks = {
    hitTest: () => (hit ? handle : null),
    wantsDrag: () => draws,
    onClick: (p: Point) => log.push(`click ${at(p)}`),
    onHandleDrag: (_: Handle, p: Point) => log.push(`drag ${at(p)}`),
    onHandleDrop: () => log.push('drop'),
    onDragStart: (p: Point) => log.push(`start ${at(p)}`),
    onDragMove: (p: Point) => log.push(`move ${at(p)}`),
    onDragEnd: (p: Point) => log.push(`end ${at(p)}`),
  } as unknown as ViewerCallbacks;
  HTMLCanvasElement.prototype.getContext = (() => ({})) as unknown as HTMLCanvasElement['getContext'];
  const viewer = new Viewer(document.createElement('div'), callbacks);
  viewer.source = document.createElement('canvas');
  // jsdom has no pointer capture.
  const captured = new Set<number>();
  viewer.canvas.setPointerCapture = (id) => void captured.add(id);
  viewer.canvas.hasPointerCapture = (id) => captured.has(id);
  const send = (type: string, id: number, x = 0, y = 0, button = 0) => {
    if (type === 'pointerup' || type === 'pointercancel') captured.delete(id);
    viewer.canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, button }));
  };
  return { viewer, log, send, captured };
}

test('a second finger during a handle drag leaves the drag to the first one', () => {
  const { log, send, viewer } = setup({ hit: true });
  send('pointerdown', 1, 10, 10);
  send('pointermove', 1, 30, 10);
  send('pointerdown', 2, 200, 200);
  send('pointermove', 2, 250, 250);
  send('pointerup', 2, 250, 250);
  send('pointerleave', 2);
  assert.deepEqual(viewer.hover?.img, { x: 30, y: 10 });
  send('pointermove', 1, 40, 10);
  send('pointerup', 1, 40, 10);
  assert.deepEqual(log, ['drag 30,10', 'drag 40,10', 'drop']);
  // The next gesture starts afresh.
  send('pointerdown', 3, 10, 10);
  send('pointerup', 3, 10, 10);
  assert.equal(log.at(-1), 'click 10,10');
});

test('a drawing cancelled with a second finger down ends where the first one was', () => {
  const { log, send } = setup({ draws: true });
  send('pointerdown', 1, 10, 10);
  send('pointermove', 1, 50, 60);
  send('pointerdown', 2, 200, 200);
  send('pointermove', 2, 250, 250);
  send('pointercancel', 1);
  send('pointerup', 2, 250, 250);
  assert.deepEqual(log, ['start 10,10', 'move 50,60', 'end 50,60']);
});

test('a pointer whose release was lost does not lock the viewer', () => {
  const { log, send, captured } = setup();
  send('pointerdown', 1, 10, 10);
  captured.delete(1);
  send('pointerdown', 2, 20, 20);
  send('pointerup', 2, 20, 20);
  assert.deepEqual(log, ['click 20,20']);
});

test('mouse: a left drag, a middle drag and Space + drag pan; a press without movement clicks', () => {
  const { viewer, log, send } = setup();
  const drag = (button: number) => {
    const { ox, oy } = viewer;
    send('pointerdown', 1, 10, 10, button);
    send('pointermove', 1, 40, 30);
    send('pointerup', 1, 40, 30, button);
    return [viewer.ox - ox, viewer.oy - oy];
  };
  assert.deepEqual(drag(0), [30, 20]);
  assert.deepEqual(drag(1), [30, 20]);
  viewer.spaceDown = true;
  assert.deepEqual(drag(0), [30, 20]);
  viewer.spaceDown = false;
  assert.deepEqual(log, []);
  send('pointerdown', 1, viewer.ox + 5, viewer.oy + 6);
  send('pointerup', 1, viewer.ox + 5, viewer.oy + 6);
  assert.deepEqual(log, ['click 5,6']);
});
