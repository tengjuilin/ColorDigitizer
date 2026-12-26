// The landing page: shows the apps that are on in Settings → Apps (set on the extract page, kept in localStorage).
import { updateAppLinks } from '../extract/settings/app-links.ts';
import { normalizeSettings, SETTINGS_STORE } from '../extract/settings/settings.ts';
import { readStored } from '../extract/settings/storage.ts';

function update() {
  let raw: unknown = null;
  try {
    raw = JSON.parse(readStored(SETTINGS_STORE) as string);
  } catch {
    // Unreadable or unavailable storage: the default apps.
  }
  updateAppLinks(normalizeSettings(raw).apps);
}

update();
// Back from the extract page (a page kept in memory does not run again), and changes made in another tab.
window.addEventListener('pageshow', (e) => e.persisted && update());
window.addEventListener('storage', update);
