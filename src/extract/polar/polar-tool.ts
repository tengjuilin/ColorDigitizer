// The Polar tool: pie and donut charts, polar scatter and line plots, radar and rose charts. A polar panel has
// a center, a radial axis and an angle calibration (panel.polar, types/chart.ts) instead of a grid or a
// colorbar, and renders PDFs at the chart resolution.
import type { PolarResult, Workspace } from '../../types/index.ts';
import { CHART_RENDER_SCALE } from '../plot/plot-tool.ts';
import { polarPanelFiles } from '../project/chart-files.ts';
import { polarProblem, polarResult } from './polar-result.ts';

export function setupPolarTool(ws: Workspace) {
  ws.addTool({
    kind: 'polar',
    label: 'Polar',
    title: 'FigExtract Agents · Polar',
    hiddenSections: ['sec-grid', 'sec-colorbar'],
    minRenderScale: CHART_RENDER_SCALE,
    computeResult: (panel) => polarResult(panel),
    resultKey: (panel) => [panel.polar],
    panelProblem: polarProblem,
    panelFiles: (panels, results, bases) =>
      panels.flatMap((p, i) => (results[i].error ? [] : polarPanelFiles(p, results[i] as PolarResult, bases[i]))),
    sections: [],
  });
}
