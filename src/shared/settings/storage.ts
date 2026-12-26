// Reading localStorage across the rename from FigExtract Agents to ColorDigitizer (2026-12-25).

const PREFIX = 'colordigitizer.';
const OLD_PREFIX = 'figextract.';

/** The value stored under `key`. One saved under the app's old name is moved first; it is not left behind,
 *  because the settings can hold an API key. Throws when storage is unavailable, like localStorage. */
export function readStored(key: string): string | null {
  const oldKey = key.replace(PREFIX, OLD_PREFIX);
  const old = localStorage.getItem(oldKey);
  if (old !== null) {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, old);
    localStorage.removeItem(oldKey);
  }
  return localStorage.getItem(key);
}
