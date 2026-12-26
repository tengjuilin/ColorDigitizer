// How the Polar cards reach the tool's shared context (`qctx`, made in polar-tool.ts). setupPolarTool registers it
// before the cards mount; tests register a fake one.
import { createToolContext } from '@/core/react/tool-context.ts';
import type { PolarToolContext } from '../polar-tool.ts';

const polarContext = createToolContext<PolarToolContext>('setupPolarTool');

export const setPolarToolContext = polarContext.set;
export const usePolarTool = polarContext.get;
