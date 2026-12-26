import { rgbToHex } from 'colormeris';
import { colorAtT } from '@/core/imaging/colorbar.ts';
import { bilinear, cellSamplePolygon, outerCorners } from '@/core/imaging/grid.ts';
import { effectiveLabels, gridGeometry } from '@/core/project/project.ts';
import { createViewCache, polygonsPath } from '@/core/workspace/draw.ts';
import type {
  Cell,
  Grid,
  HeatmapCell,
  HeatmapResult,
  Panel,
  ToolHooks,
  ViewerApi,
  Workspace,
} from '@/shared/types/index.ts';
import { formatNumber } from '@/shared/utils/tables.ts';
import { heatmapPanelFiles } from './heatmap-files.ts';
import { boundPrefix, highlightTableCell, luminance, OFF_MAP } from './results-table.ts';
import { extractPanel, panelProblem } from './sampling.ts';

// Heatmap tool: extract one value per grid cell by matching the cell's color
// against the calibrated colorbar. setupHeatmapTool(ws) registers it with a
// workspace (workspace.ts). Its sidebar is React: the Grid card (shared), the Results card
// (cards/heatmap-results-card.tsx, table in results-table.ts).

export function setupHeatmapTool(ws: Workspace) {
  const { app, viewer } = ws;

  ws.addTool({
    kind: 'heatmap',
    label: 'Heatmap',
    title: 'ColorDigitizer · Heatmap',
    computeResult: (panel, image) => extractPanel(image, panel),
    resultKey: (panel) => [gridGeometry(panel.grid), panel.colorbar, panel.settings],
    panelProblem,
    panelFiles: (panels, results, bases) => panels.flatMap((p, i) => heatmapPanelFiles(p, results[i], bases[i])),
    sections: ['sec-hm-results'],
    guided: true,
    gridTexts: ['Click the outer top-left corner of the heatmap.', 'Click the outer bottom-right corner.'],
    drawUnderGrid,
    drawOverGrid,
    hoverText,
    onHoverCell: (cell) => {
      highlightTableCell(document.getElementById('result-table'), cell);
      viewer.requestDraw();
    },
  } satisfies ToolHooks);

  // ---------------------------------------------------------------- overlay

  // result.cells → cells grouped by the hex color of their repainted value,
  // kept per result: the colors only change with the values, but the overlay
  // redraws on every pan, zoom and hover.
  const reconColors = new WeakMap<HeatmapResult, Map<string, [number, number][]>>();
  function reconColorsFor(result: HeatmapResult) {
    let hit = reconColors.get(result);
    if (!hit) {
      const groups = (hit = new Map<string, [number, number][]>());
      result.cells.forEach((row, r) =>
        row.forEach((c, k) => {
          // Empty and off-map cells have no value to repaint.
          if (c.empty || c.status === 'off-map') return;
          const hex = rgbToHex(colorAtT(result.samples, c.t));
          if (!groups.has(hex)) groups.set(hex, []);
          groups.get(hex)!.push([r, k]);
        }),
      );
      reconColors.set(result, hit);
    }
    return hit;
  }

  // The cells of a result that `kindOf` puts in each kind, in reading order, kept per result like the colors above.
  // Marks and shades are apart because every frame of a corner or colorbar drag has a new result, whose cells may be
  // too small for the shades to be drawn.
  function cellsByKind<K extends string>(kindOf: (c: HeatmapCell) => K | null) {
    const cache = new WeakMap<HeatmapResult, Partial<Record<K, [number, number][]>>>();
    return (result: HeatmapResult) => {
      let hit = cache.get(result);
      if (!hit) {
        const kinds: Partial<Record<K, [number, number][]>> = (hit = {});
        result.cells.forEach((row, r) =>
          row.forEach((c, k) => {
            const kind = kindOf(c);
            if (kind) (kinds[kind] ??= []).push([r, k]);
          }),
        );
        cache.set(result, hit);
      }
      return hit;
    };
  }
  // An empty cell is never flagged.
  const marksOf = cellsByKind((c) => (c.empty ? 'empty' : c.flagged ? 'flagged' : null));
  const shadesOf = cellsByKind((c) => (c.empty ? null : luminance(c.rgb!) > 0.45 ? 'light' : 'dark'));

  // The outlines of `cells` as one path. With dot centers they follow each dot's radius from the result.
  const cellsPath = (v: ViewerApi, grid: Grid, cells: [number, number][], result: Partial<HeatmapResult>) =>
    polygonsPath(v, cells, ([r, k]) => cellSamplePolygon(grid, r, k, result.cells?.[r]?.[k]?.radius ?? null));

  // The paths on screen, kept per result while the view and the grid stay the same (a new cell under the pointer
  // redraws the overlay). The grid is mutated in place, so its values are in the key.
  const reconPaths = createViewCache<HeatmapResult, [string, Path2D][]>();
  const samplePaths = createViewCache<Partial<HeatmapResult>, { light: Path2D; dark: Path2D; unknown: Path2D }>();
  const flagPaths = createViewCache<HeatmapResult, Path2D>();
  const gridKey = (grid: Grid) => JSON.stringify(gridGeometry(grid));

  // Reconstruction: repaint each sampled area with the color its value maps to,
  // one path and fill per color.
  function drawUnderGrid(ctx: CanvasRenderingContext2D, v: ViewerApi, panel: Panel, active: boolean) {
    if (!active || !app.showRecon) return;
    const result = ws.resultFor(panel) as HeatmapResult;
    if (!result.cells) return;
    const g = panel.grid;
    const paths = reconPaths(v, result, gridKey(g), () =>
      Array.from(reconColorsFor(result), ([hex, cells]) => [hex, cellsPath(v, g, cells, result)]),
    );
    for (const [hex, path] of paths) {
      ctx.fillStyle = hex;
      ctx.fill(path);
    }
  }

  // Sampled areas (when cells are large enough to read) and flagged cells,
  // each kind stroked as one path.
  function drawOverGrid(ctx: CanvasRenderingContext2D, v: ViewerApi, panel: Panel, active: boolean) {
    if (!active) return;
    const g = panel.grid;
    const c = outerCorners(g);
    const result = ws.resultFor(panel) as Partial<HeatmapResult>;
    const done = result.cells ? (result as HeatmapResult) : null;
    const cellPx = Math.min(
      (Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y) / g.cols) * v.scale,
      (Math.hypot(c[3].x - c[0].x, c[3].y - c[0].y) / g.rows) * v.scale,
    );
    if (cellPx > 10 && !app.showRecon) {
      // The outline adapts to the sampled color: dark on light cells, white on
      // dark ones. Before there is a result, white dashes over a dark line.
      const { light, dark, unknown } = samplePaths(v, result, gridKey(g), () => {
        const shades = done ? shadesOf(done) : {};
        return {
          light: cellsPath(v, g, shades.light ?? [], result),
          dark: cellsPath(v, g, shades.dark ?? [], result),
          unknown: cellsPath(v, g, done ? [] : allCells(g), result),
        };
      });
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.stroke(unknown);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.stroke(light);
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.stroke(dark);
      ctx.stroke(unknown);
      ctx.setLineDash([]);
    }
    if (!done) return;
    const { flagged = [], empty = [] } = marksOf(done);
    ctx.lineWidth = 2;
    ctx.strokeStyle = ws.COLORS.flag;
    ctx.stroke(flagPaths(v, done, gridKey(g), () => cellsPath(v, g, flagged, done)));
    // Empty cells (no dot found) get a small cross at their center.
    if (cellPx > 6) {
      ctx.beginPath();
      const s = Math.min(5, cellPx / 6);
      for (const [r, k] of empty) {
        const p = v.toScreen(bilinear(c, (k + 0.5) / g.cols, (r + 0.5) / g.rows));
        ctx.moveTo(p.x - s, p.y - s);
        ctx.lineTo(p.x + s, p.y + s);
        ctx.moveTo(p.x + s, p.y - s);
        ctx.lineTo(p.x - s, p.y + s);
      }
      // Dark with a white border, so it shows on the usual white background and on dark figures.
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.stroke();
    }
  }

  function allCells(g: Grid) {
    const cells: [number, number][] = [];
    for (let r = 0; r < g.rows; r++) for (let k = 0; k < g.cols; k++) cells.push([r, k]);
    return cells;
  }

  function hoverText(panel: Panel, cell: Cell | null) {
    if (!cell) return '';
    const rl = effectiveLabels(panel.grid.rowLabels, panel.grid.rows, 'R')[cell.row];
    const cl = effectiveLabels(panel.grid.colLabels, panel.grid.cols, 'C')[cell.col];
    const c = (ws.resultFor(panel) as Partial<HeatmapResult>).cells?.[cell.row]?.[cell.col];
    if (c?.empty) return `${rl} / ${cl}: no dot`;
    if (c?.status === 'off-map') return `${rl} / ${cl}: no value (${OFF_MAP[c.reason!] || 'not on the colorbar'})`;
    return c
      ? `${rl} / ${cl}: ${boundPrefix(c)}${formatNumber(c.value)}  (ΔE ${c.deltaE.toFixed(1)})`
      : `${rl} / ${cl}`;
  }
}
