// The ROI tool's results on a fake workspace: the last numbers stay while something is dragged, and nothing keeps
// a page image that is no longer shown.
import assert from 'node:assert/strict';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { cmap, makeImage, paintColorbar, setPixel, VIRIDISH } from '@tests/helpers/images.ts';
import { test } from 'vitest';
import { createPanel, createRoi } from '@/core/project/project.ts';
import { setupRoiTool } from '@/modules/roi/roi-tool.ts';
import type { PixelImage, RoiResult, ToolHooks, ViewerApi, Workspace } from '@/shared/types/index.ts';

// A page with one flat color (position s on the colormap) and a colorbar from 0 to 1.
function page(s: number) {
  const img = makeImage(120, 110);
  for (let y = 0; y < 110; y++) for (let x = 0; x < 80; x++) setPixel(img, x, y, cmap(VIRIDISH, s));
  paintColorbar(img, 100, 110, 5, 105, VIRIDISH);
  return img;
}

function setup() {
  const panel = createPanel('p', 1, 'roi');
  panel.colorbar.start = { x: 105, y: 105 };
  panel.colorbar.end = { x: 105, y: 5 };
  panel.colorbar.ticks = [
    { x: 105, y: 105, value: 0 },
    { x: 105, y: 5, value: 1 },
  ];
  panel.rois.push(createRoi('rect', { cx: 30, cy: 30, rx: 10, ry: 10 }, { name: 'ROI 1', replicate: false }));
  const app = { drag: null as object | null, mode: null, imageData: null };
  let hooks!: ToolHooks;
  const ws = {
    app,
    viewer: {},
    activePanel: () => panel,
    addTool: (t: ToolHooks) => (hooks = t),
    addHotkey: () => {},
    color: () => '#ff0000',
    resultFor: () => ({ error: 'not read' }),
  } as unknown as Workspace;
  setupRoiTool(ws);
  const mean = (img: PixelImage) => (hooks.computeResult(panel, img) as RoiResult).rows[0].stats.mean;
  return { panel, app, hooks, mean };
}

test('the last numbers stay while something is dragged, and the drop quantifies again', () => {
  const { panel, app, hooks } = setup();
  const img = page(0.6);
  const before = hooks.computeResult(panel, img);
  app.drag = {};
  panel.rois[0].geom = { cx: 40, cy: 40, rx: 20, ry: 20 };
  assert.equal(hooks.computeResult(panel, img), before);
  app.drag = null;
  const after = hooks.computeResult(panel, img) as RoiResult;
  assert.ok(after.rows[0].stats.areaPx > 2 * (before as RoiResult).rows[0].stats.areaPx);
});

test('a drag on another image of the panel does not show the numbers of the first', () => {
  const { app, mean } = setup();
  const first = mean(page(0.2));
  app.drag = {};
  assert.ok(mean(page(0.8)) > first + 0.4);
});

test('an image that is no longer shown is not kept in memory', async () => {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  const { mean } = setup();
  const quantified = () => {
    const img = page(0.5);
    mean(img);
    return new WeakRef(img);
  };
  const ref = quantified();
  // A WeakRef holds its target until the task that made it ends.
  for (let i = 0; i < 20 && ref.deref(); i++) {
    await new Promise((r) => setTimeout(r));
    gc();
  }
  assert.ok(!ref.deref()); // not assert.equal: a failure would print the whole image
  mean(page(0.5)); // the tool itself is still alive
});

test('the signal mask of another image is dropped, also when it is not drawn again', async () => {
  const { panel, app, hooks } = setup();
  const { useRoiContext } = await import('@/modules/roi/cards/roi-context.ts');
  const { state } = useRoiContext();
  const canvas = {} as HTMLCanvasElement;
  const shown = page(0.5) as unknown as ImageData;
  Object.assign(app, { imageData: shown });
  state.mask = { key: 'k', img: shown, canvas };
  panel.rois = [];
  const draw = () => hooks.drawOverlay!({} as CanvasRenderingContext2D, {} as ViewerApi, panel, [panel]);
  draw();
  assert.equal(state.mask?.canvas, canvas);
  Object.assign(app, { imageData: page(0.5) });
  draw();
  assert.ok(!state.mask);
});
