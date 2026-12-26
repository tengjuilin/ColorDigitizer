import * as m_colormeris from 'colormeris';
import * as m_core_colorbar from '@/core/imaging/colorbar.ts';
import * as m_core_grid from '@/core/imaging/grid.ts';
import * as m_core_locate from '@/core/imaging/locate.ts';
import * as m_project_project from '@/core/project/project.ts';
import * as m_project_projectZip from '@/core/project/project-zip.ts';
import { preloadPdfjs } from '@/core/workspace/pdf-loader.ts';
import { createWorkspace } from '@/core/workspace/workspace.ts';
import { createAgentApi } from '@/modules/agent/api.ts';
import * as m_agent_decide from '@/modules/agent/decide.ts';
import * as m_agent_labels from '@/modules/agent/labels.ts';
import * as m_agent_llm from '@/modules/agent/llm.ts';
import * as m_agent_schema from '@/modules/agent/schema.ts';
import { setupAgentPanel } from '@/modules/agent/ui/agent-card.tsx';
import { setupLabelReader } from '@/modules/agent/ui/labels-reader.ts';
import * as m_heatmap_files from '@/modules/heatmap/heatmap-files.ts';
import { setupHeatmapTool } from '@/modules/heatmap/heatmap-tool.ts';
import * as m_heatmap_sampling from '@/modules/heatmap/sampling.ts';
import * as m_map_field from '@/modules/map/field.ts';
import * as m_map_files from '@/modules/map/map-files.ts';
import { setupMapTool } from '@/modules/map/map-tool.ts';
import { setupPlotTool } from '@/modules/plot/plot-tool.ts';
import { setupPolarTool } from '@/modules/polar/polar-tool.ts';
import * as m_roi_geometry from '@/modules/roi/geometry.ts';
import * as m_roi_quantify from '@/modules/roi/quantify.ts';
import * as m_roi_files from '@/modules/roi/roi-files.ts';
import { setupRoiTool } from '@/modules/roi/roi-tool.ts';
import { setupSettings } from '@/modules/settings/settings-dialog.ts';
import * as m_settings_settings from '@/shared/settings/settings.ts';
import * as m_utils_tables from '@/shared/utils/tables.ts';
import { mountCards } from './mount-cards.tsx';

// One page, three tools sharing one workspace: the loaded file, pages and
// project (with every tool's panels) persist when switching tools. The tool
// follows the URL hash (#heatmap, #roi or #map) so links and reloads keep it.

// If anything here fails (a script that did not load, a stale cached file),
// say so on the page. Otherwise the example buttons work but no tool exists.
function showStartupError(err: unknown) {
  console.error(err);
  const el = document.createElement('div');
  el.setAttribute('role', 'alert');
  // Tokens from base.css, with fallbacks in case the stylesheet is what failed to load.
  el.style.cssText =
    'position:fixed;top:0;left:0;right:0;z-index:var(--z-alert,99);padding:10px 14px;background:var(--danger,#b3261e);color:var(--danger-contrast,#fff);font:var(--fs-base,14px) var(--font,system-ui,sans-serif)';
  el.textContent = `ColorDigitizer could not start (${(err as Error)?.message || err}). Try a hard refresh (Ctrl+Shift+R). If it persists, report the first error in the browser console.`;
  document.body.prepend(el);
}

// Browser debugging: `ColorDigitizer.someFn` in the console reaches the pure
// modules, as it did when every script registered on globalThis.ColorDigitizer.
if (import.meta.env.DEV) {
  globalThis.ColorDigitizer = Object.freeze(
    Object.assign(
      {},
      m_colormeris,
      m_core_grid,
      m_core_colorbar,
      m_core_locate,
      m_project_project,
      m_project_projectZip,
      m_utils_tables,
      m_settings_settings,
      m_heatmap_sampling,
      m_heatmap_files,
      m_roi_geometry,
      m_roi_quantify,
      m_roi_files,
      m_map_field,
      m_map_files,
      m_agent_schema,
      m_agent_llm,
      m_agent_decide,
      m_agent_labels,
    ),
  );
}

try {
  const ws = createWorkspace(mountCards);
  // Settings dialog (settings-dialog.ts): loads the stored settings into ws.settings.
  const settings = setupSettings(ws);
  setupHeatmapTool(ws);
  setupRoiTool(ws);
  setupMapTool(ws);
  setupPlotTool(ws);
  setupPolarTool(ws);

  const HASH_TOOLS = { '#roi': 'roi', '#map': 'map', '#plot': 'plot', '#polar': 'polar' } as const;
  const toolFromHash = () => HASH_TOOLS[location.hash as keyof typeof HASH_TOOLS] || 'heatmap';
  // Quiet: no sidebar render yet, so imperative renderers never reach a migrated card's ids before it is mounted.
  ws.setTool(toolFromHash(), { quiet: true });
  // React cards (mount-cards.tsx) go in before the first render and before anything reads their ids.
  ws.mountCards(settings);
  ws.render();
  window.addEventListener('hashchange', () => ws.setTool(toolFromHash()));

  // Typed API for software agents (agent/api.ts).
  window.colordigitizer = createAgentApi(ws);
  // Dev builds: the workspace for harnesses that drive the agent runner with a scripted client.
  if (import.meta.env.DEV) (globalThis as { ColorDigitizerDev?: object }).ColorDigitizerDev = { ws };
  // The Panels card and the Agent card show review verdicts through ws.
  ws.reviewStatus = window.colordigitizer.reviewStatus;
  // LLM agent for heatmaps (agent/ui/agent-card.tsx, agent/runner.ts).
  setupAgentPanel(ws, window.colordigitizer, settings);
  // Grid card: read row and column labels with a vision LLM (agent/ui/labels-reader.ts).
  setupLabelReader(ws, settings);
  // pdf.js and its worker, ready before the first PDF is opened.
  if (typeof requestIdleCallback === 'function') requestIdleCallback(preloadPdfjs, { timeout: 2000 });
  else setTimeout(preloadPdfjs, 500);
} catch (err) {
  showStartupError(err);
}
