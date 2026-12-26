// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { canvasDataUrl, canvasToPngBlob } from '@/core/workspace/pdf-loader.ts';

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' })); // no PDF is opened here

afterEach(() => vi.unstubAllGlobals());

// Frames by hand: `run` calls the ones asked for, `pending` counts them.
function fakeFrames() {
  const waiting = new Map<number, () => void>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => {
    waiting.set(++id, fn);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (n: number) => waiting.delete(n));
  return {
    pending: () => waiting.size,
    run() {
      const fns = [...waiting.values()];
      waiting.clear();
      for (const fn of fns) fn();
    },
  };
}

function fakeCanvas() {
  const calls: { done: (b: Blob | null) => void; args: unknown[] }[] = [];
  const toBlob = (done: (b: Blob | null) => void, ...args: unknown[]) => calls.push({ done, args });
  return { calls, canvas: { toBlob } as unknown as HTMLCanvasElement };
}

test('a canvas is encoded with frames running, which stop when the picture is there', async () => {
  const frames = fakeFrames();
  const { calls, canvas } = fakeCanvas();
  const png = canvasToPngBlob(canvas);
  for (let i = 0; i < 3; i++) {
    assert.equal(frames.pending(), 1);
    frames.run();
  }
  assert.equal(calls[0].args[0], 'image/png');
  const blob = new Blob(['x'], { type: 'image/png' });
  calls[0].done(blob);
  assert.equal(await png, blob);
  assert.equal(frames.pending(), 0);
});

test('a canvas that cannot be encoded is an error, and the frames stop', async () => {
  const frames = fakeFrames();
  const { calls, canvas } = fakeCanvas();
  const png = canvasToPngBlob(canvas);
  calls[0].done(null);
  await assert.rejects(png, /^Error: Could not encode PNG\.$/);
  const url = canvasDataUrl(canvas, 'image/jpeg', 0.9);
  assert.deepEqual(calls[1].args, ['image/jpeg', 0.9]);
  calls[1].done(null);
  await assert.rejects(url, /^Error: Could not encode image\/jpeg\.$/);
  assert.equal(frames.pending(), 0);
});
