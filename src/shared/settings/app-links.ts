// Which apps the navigation shows (Settings → Apps). Shared by the extract page's tool switch and the landing
// page's links and cards, which all name their app in data-tool-link. Both pages' HTML starts with the default
// apps, so a visitor who never changed the setting sees nothing move while the page loads.
import type { Settings, ToolKind } from '@/shared/types/index.ts';

/** Hide the links of apps that are off. The app in use keeps its link, so the bar always shows where you are. */
export function updateAppLinks(apps: Settings['apps']) {
  for (const el of document.querySelectorAll<HTMLElement>('[data-tool-link]'))
    el.hidden = !apps[el.dataset.toolLink as ToolKind] && el.getAttribute('aria-current') !== 'page';
}
