// Mounts the React sidebar cards into their section shells in extract.html. The workspace keeps owning each
// section's `hidden` attribute; React owns the children. Cards register here as they are migrated.
import { type ComponentType, StrictMode, useRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { useSectionVisible, useWorkspace, WsContext, type WsContextValue } from '@/core/react/use-workspace.ts';
import { AgentCard } from '@/modules/agent/ui/agent-card.tsx';
import { HeatmapResultsCard } from '@/modules/heatmap/cards/heatmap-results-card.tsx';
import { AxesCard } from '@/modules/map/axes/axes-card.tsx';
import { MapResultsCard } from '@/modules/map/cards/map-results-card.tsx';
import { ProfilesCard } from '@/modules/map/cards/profiles-card.tsx';
import { DatasetsCard } from '@/modules/plot/cards/datasets-card.tsx';
import { PlotAxesCard } from '@/modules/plot/cards/plot-axes-card.tsx';
import { PlotResultsCard } from '@/modules/plot/cards/plot-results-card.tsx';
import { PolarChartCard } from '@/modules/polar/cards/polar-chart-card.tsx';
import { PolarDataCard } from '@/modules/polar/cards/polar-data-card.tsx';
import { PolarResultsCard } from '@/modules/polar/cards/polar-results-card.tsx';
import { RegionsCard } from '@/modules/roi/cards/regions-card.tsx';
import { RoiResultsCard } from '@/modules/roi/cards/roi-results-card.tsx';
import { ColorbarCard } from '@/modules/sidebar/colorbar-card.tsx';
import { GridCard } from '@/modules/sidebar/grid-card.tsx';
import { PanelsCard } from '@/modules/sidebar/panels-card.tsx';
import { ScaleCard } from '@/modules/sidebar/scale-bar-card.tsx';
import type { SettingsSource } from '@/shared/types/index.ts';
import { SettingsProvider } from '@/shared/ui/index.ts';

/** [id of the section shell, card component]. */
export const CARD_REGISTRY: [sectionId: string, Component: ComponentType][] = [
  ['sec-panels', PanelsCard],
  ['sec-grid', GridCard],
  ['sec-colorbar', ColorbarCard],
  ['sec-hm-results', HeatmapResultsCard],
  ['sec-axes', AxesCard],
  ['sec-profiles', ProfilesCard],
  ['sec-map-results', MapResultsCard],
  ['sec-plot-axes', PlotAxesCard],
  ['sec-plot-data', DatasetsCard],
  ['sec-plot-results', PlotResultsCard],
  ['sec-polar-chart', PolarChartCard],
  ['sec-polar-data', PolarDataCard],
  ['sec-polar-results', PolarResultsCard],
  ['sec-agent', AgentCard],
  ['sec-rois', RegionsCard],
  ['sec-scale', ScaleCard],
  ['sec-roi-results', RoiResultsCard],
];

// A card renders nothing until its section is first shown (sections stay hidden until a file is loaded), so
// page load pays only for React itself. Once shown it stays mounted, keeping drafts and <details> state.
function WhenShown({ section, Card }: { section: string; Card: ComponentType }) {
  useWorkspace({ section, light: false });
  const shown = useRef(false);
  if (useSectionVisible(section)) shown.current = true;
  return shown.current ? <Card /> : null;
}

// One root per section: calling mountCards again re-renders into the same roots.
const roots = new Map<string, Root>();

export function mountCards(ctx: WsContextValue, settings: SettingsSource) {
  // flushSync: a shown card's ids exist when this returns, before the imperative setup that follows.
  flushSync(() => {
    for (const [sectionId, Card] of CARD_REGISTRY) {
      const section = document.getElementById(sectionId);
      if (!section) throw new Error(`mountCards: no section #${sectionId}`);
      let root = roots.get(sectionId);
      if (!root) roots.set(sectionId, (root = createRoot(section)));
      root.render(
        <StrictMode>
          <WsContext.Provider value={ctx}>
            <SettingsProvider source={settings}>
              <WhenShown section={sectionId} Card={Card} />
            </SettingsProvider>
          </WsContext.Provider>
        </StrictMode>,
      );
    }
  });
}
