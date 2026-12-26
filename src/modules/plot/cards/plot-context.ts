// How the Plot cards reach the tool's shared context (`pctx`, made in plot-tool.ts). setupPlotTool registers it
// before the cards mount; tests register a fake one.
import { createToolContext } from '@/core/react/tool-context.ts';
import type { PlotToolContext } from '../plot-tool.ts';

const plotContext = createToolContext<PlotToolContext>('setupPlotTool');

export const setPlotToolContext = plotContext.set;
export const usePlotTool = plotContext.get;
