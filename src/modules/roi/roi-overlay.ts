import { readPixel } from '@/core/imaging/grid.ts';
import { boxLabel, colorbarProblem } from '@/core/project/project.ts';
import {
  addPolygon,
  createViewCache,
  drawHandle,
  outlinedText,
  polygonsPath,
  polyPath,
  strokeDual,
} from '@/core/workspace/draw.ts';
import { drawScaleBar, drawScalePreview } from '@/modules/sidebar/scale-bar.ts';
import { hexToRgb } from '@/shared/settings/settings.ts';
import type { Cell, Mode, Panel, Point, Roi, RoiResult, RoiRow, ViewerApi } from '@/shared/types/index.ts';
import { boxGeom, instanceBounds, type RoiInstance, roiControlPoints, roiFromLocal, shapeOutline } from './geometry.ts';
import { metricFor, metricValue, panelClassifier, shortNumber } from './quantify.ts';
import type { RoiToolContext } from './roi-tool.ts';

// Rows of the signal mask painted at once.
const MASK_ROWS = 256;

// ROI tool, DOM: what the tool draws over the image (regions with their
// labels, edit handles, the scale bar, the signal mask, previews while
// drawing) and the readout hover text. Set up by roi-tool.ts.
//
// rctx: { ws, state, selectedRoi, roiColor, regionAt, instances } (see roi-tool.ts).
export function setupRoiOverlay(rctx: RoiToolContext) {
  const { ws, state } = rctx;

  // The copies of a region as one path, kept while they (roi-tool.ts makes a new array when one changes) and the
  // view stay the same.
  const copiesPath = createViewCache<RoiInstance[], Path2D>();

  // result → its rows by region and box, kept per result: the overlay looks up each copy's row on every redraw.
  const rowMaps = new WeakMap<RoiResult, Map<string, RoiRow>>();
  function rowsByInstance(result: RoiResult) {
    let hit = rowMaps.get(result);
    if (!hit) {
      hit = new Map();
      if (!result.error) for (const r of result.rows) hit.set(`${r.roi.id}|${r.row},${r.col}`, r);
      rowMaps.set(result, hit);
    }
    return hit;
  }

  function drawOverlay(ctx: CanvasRenderingContext2D, v: ViewerApi, panel: Panel) {
    // The mask is as large as the page: it goes when it is not shown (making it again takes a moment).
    if (state.showMask) drawMask(ctx, v, panel);
    else state.mask = null;
    const result = ws.resultFor(panel) as RoiResult;
    const byInstance = rowsByInstance(result);
    ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
    ctx.textBaseline = 'bottom';
    for (const roi of panel.rois) {
      const color = rctx.roiColor(panel, roi);
      const selected = roi.id === state.selectedId;
      // All copies of a region as one path: one fill and stroke per region,
      // not per copy.
      const instances = rctx.instances(roi, panel.grid);
      const path = copiesPath(v, instances, '', () => polygonsPath(v, instances, (inst) => inst.outline));
      if (selected) {
        ctx.globalAlpha = 0.15;
        ctx.fillStyle = color;
        ctx.fill(path);
        ctx.globalAlpha = 1;
      }
      strokeDual(ctx, color, selected ? 2.5 : 1.5, undefined, path);
      for (const inst of instances) {
        // Label with the current metric when the copy is big enough on screen.
        const { x0, y0, x1 } = instanceBounds(inst);
        const widthPx = (x1 - x0) * v.scale;
        if (widthPx < 36) continue;
        const r = byInstance.get(`${roi.id}|${inst.row},${inst.col}`) || byInstance.get(`${roi.id}|null,null`);
        const value = r ? metricValue(r.stats, metricFor(state.metric, !!panel.scale)) : null;
        const label = value === null || value === undefined ? roi.name : `${roi.name}: ${shortNumber(value)}`;
        const s = v.toScreen({ x: (x0 + x1) / 2, y: y0 });
        const w = ctx.measureText(label).width;
        outlinedText(ctx, label, s.x - w / 2, s.y - 3, color);
      }
    }
    const sel = rctx.selectedRoi();
    if (sel) {
      const color = rctx.roiColor(panel, sel);
      for (const inst of rctx.instances(sel, panel.grid)) {
        for (const q of roiControlPoints(sel))
          drawHandle(
            ctx,
            v,
            roiFromLocal(sel, panel.grid, inst.row!, inst.col!, q),
            color,
            sel.shape === 'polygon' ? 'circle' : 'square',
          );
      }
    }
    if (panel.scale) drawScaleBar(ws, ctx, v, panel.scale);
  }

  function drawModePreview(ctx: CanvasRenderingContext2D, v: ViewerApi, m: Mode, hover: Point | undefined) {
    if ((m.type === 'ellipse' || m.type === 'rect') && state.draft) {
      const roi = { shape: m.type as Roi['shape'], geom: boxGeom(state.draft.a, state.draft.b, state.draft.equal) };
      polyPath(ctx, v, shapeOutline(roi));
      strokeDual(ctx, ws.color('roiDraft') as string, 1.5, [6, 4]);
    } else if (m.type === 'polygon' && m.points.length) {
      ctx.beginPath();
      addPolygon(ctx, v, hover ? [...m.points, hover] : m.points, false);
      strokeDual(ctx, ws.color('roiDraft') as string, 1.5, [6, 4]);
      m.points.forEach((q, i) =>
        drawHandle(ctx, v, q, i === 0 ? ws.COLORS.highlight : (ws.color('roiDraft') as string), 'circle'),
      );
    } else {
      drawScalePreview(ws, ctx, v, m, hover);
    }
  }

  // Tint pixels counted as signal and flagged colors (colors.roiSignal, roiFlagged).
  function drawMask(ctx: CanvasRenderingContext2D, v: ViewerApi, panel: Panel) {
    if (colorbarProblem(panel)) return;
    const img = ws.app.imageData!;
    const tint = [ws.color('roiSignal') as string, ws.color('roiFlagged') as string];
    const key = JSON.stringify([panel.colorbar, panel.settings, tint]);
    // Looked up by the image itself, not its page number: another file can have a page 1 of the same size.
    let mask = state.mask?.get(img);
    if (mask?.key !== key) {
      const classify = panelClassifier(img, panel);
      const at =
        classify.img === img
          ? classify.once
          : (i: number) => classify(readPixel(img, i % img.width, Math.floor(i / img.width)));
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const mctx = canvas.getContext('2d')!;
      const rgba = (...c: number[]) => new Uint32Array(new Uint8ClampedArray(c).buffer)[0];
      const signal = rgba(...hexToRgb(tint[0]), 120);
      const flagged = rgba(...hexToRgb(tint[1]), 170);
      // In strips: a second buffer of the page's size would take as much memory as the page.
      for (let y = 0; y < img.height; y += MASK_ROWS) {
        const out = mctx.createImageData(img.width, Math.min(MASK_ROWS, img.height - y));
        // Write whole pixels through a 32-bit view (in the platform's byte order).
        const px = new Uint32Array(out.data.buffer);
        const first = y * img.width;
        for (let i = 0; i < px.length; i++) {
          const c = at(first + i);
          if (c.signal) px[i] = c.flagged ? flagged : signal;
        }
        mctx.putImageData(out, 0, y);
      }
      mask = { key, canvas };
      state.mask = new WeakMap([[img, mask]]);
    }
    ctx.imageSmoothingEnabled = v.scale < 2;
    ctx.drawImage(mask.canvas, v.ox, v.oy, img.width * v.scale, img.height * v.scale);
  }

  function hoverText(panel: Panel, cell: Cell | null, p: Point) {
    const box = cell ? boxLabel(panel.grid, cell.row, cell.col) : '';
    const hit = rctx.regionAt(p);
    if (!hit) return box;
    const result = ws.resultFor(panel) as RoiResult;
    const r = result.error
      ? null
      : result.rows.find((x) => x.roi === hit.roi && (hit.row === null || (x.row === hit.row && x.col === hit.col)));
    const where = box ? `${box} · ` : '';
    if (!r) return `${where}${hit.roi.name}`;
    const s = r.stats;
    return `${where}${hit.roi.name}: sum ${shortNumber(s.sum)} · mean ${shortNumber(s.mean)} · max ${shortNumber(s.max)} · signal ${s.signalPx}/${s.areaPx} px`;
  }

  return { drawOverlay, drawModePreview, hoverText };
}
