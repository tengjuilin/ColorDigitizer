import type JSZipType from 'jszip';
import type {
  AgentSettings,
  AppItem,
  ColorItem,
  HotkeyAction,
  MatchingSettings,
  Rgb,
  Settings,
  SettingsGroup,
  ToolKind,
  ViewSettings,
} from '../../types/index.ts';

// Untrusted JSON read field by field; every use below is checked at run time.
// biome-ignore lint/suspicious/noExplicitAny: parsed settings.json
type Raw = any;

// App settings (pure): the agent connection, matching defaults per tool,
// the zoom and crosshair, hotkeys, overlay colors and the apps shown. Kept in localStorage by settings-dialog.ts and
// saved to or read from a settings zip (settings.json inside). Unlike
// project.json these belong to the user, not to a figure.

export const SETTINGS_SCHEMA = 'colordigitizer-settings';
// Files saved before the app was renamed from FigExtract Agents (2026-12-25).
const OLD_SETTINGS_SCHEMA = 'figextract-settings';
export const SETTINGS_VERSION = 1;
export const SETTINGS_FILE = 'settings.json';
/** localStorage key, read with readStored (storage.ts); the landing page reads it too (pages/landing.ts). */
export const SETTINGS_STORE = 'colordigitizer.settings';

// Hotkeys. A combo is a string such as "G", "Mod+Shift+Z" or "ArrowLeft";
// Mod is Ctrl, or ⌘ on a Mac. An action can have several combos.
// `group` is its section in the Settings dialog (HOTKEY_GROUPS). `tool`
// limits an action to one tool, so tools may reuse each other's keys;
// `always` also runs it before a file is open.
export const HOTKEY_GROUPS: SettingsGroup[] = [
  { id: 'general', label: 'General' },
  { id: 'view', label: 'View and pages' },
  { id: 'calibration', label: 'Calibration (all tools)' },
  { id: 'roi', label: 'ROI' },
  { id: 'map', label: 'Map' },
  { id: 'plot', label: 'Plot' },
  { id: 'polar', label: 'Polar' },
];
export const HOTKEY_ACTIONS: HotkeyAction[] = [
  { id: 'undo', group: 'general', label: 'Undo', keys: ['Mod+Z'], always: true },
  { id: 'redo', group: 'general', label: 'Redo', keys: ['Mod+Shift+Z', 'Mod+Y'], always: true },
  { id: 'fit', group: 'view', label: 'Fit to view', keys: ['F'] },
  { id: 'zoomIn', group: 'view', label: 'Zoom in', keys: ['=', '+'] },
  { id: 'zoomOut', group: 'view', label: 'Zoom out', keys: ['-'] },
  { id: 'crosshair', group: 'view', label: 'Crosshair', keys: ['C'] },
  { id: 'prevPage', group: 'view', label: 'Previous page', keys: ['ArrowLeft'] },
  { id: 'nextPage', group: 'view', label: 'Next page', keys: ['ArrowRight'] },
  { id: 'grid', group: 'calibration', label: 'Place grid corners or plot area', keys: ['G'] },
  { id: 'colorbar', group: 'calibration', label: 'Place colorbar ends', keys: ['B'] },
  { id: 'ticks', group: 'calibration', label: 'Add colorbar ticks', keys: ['T'] },
  { id: 'ellipse', group: 'roi', label: 'Ellipse region', keys: ['E'], tool: 'roi' },
  { id: 'rect', group: 'roi', label: 'Rectangle region', keys: ['R'], tool: 'roi' },
  { id: 'polygon', group: 'roi', label: 'Polygon region', keys: ['P'], tool: 'roi' },
  { id: 'xtick', group: 'map', label: 'Add x ticks', keys: ['X'], tool: 'map' },
  { id: 'ytick', group: 'map', label: 'Add y ticks', keys: ['Y'], tool: 'map' },
  { id: 'profile', group: 'map', label: 'Draw profile', keys: ['L'], tool: 'map' },
  { id: 'copyProfiles', group: 'map', label: 'Copy selected profiles', keys: ['Mod+C'], tool: 'map' },
  { id: 'pasteProfiles', group: 'map', label: 'Paste profiles', keys: ['Mod+V'], tool: 'map' },
  { id: 'sweepProfile', group: 'map', label: 'Sweep profile', keys: ['K'], tool: 'map' },
  { id: 'plotValueAxis', group: 'plot', label: 'Place value axis points', keys: ['V'], tool: 'plot' },
  { id: 'plotXtick', group: 'plot', label: 'Place x axis points', keys: ['X'], tool: 'plot' },
  { id: 'plotYtick', group: 'plot', label: 'Place y axis points', keys: ['Y'], tool: 'plot' },
  { id: 'plotAddPoints', group: 'plot', label: 'Add points', keys: ['A'], tool: 'plot' },
  { id: 'plotPickColor', group: 'plot', label: 'Pick legend group color', keys: ['P'], tool: 'plot' },
  { id: 'polarCenter', group: 'polar', label: 'Place center', keys: ['O'], tool: 'polar' },
  { id: 'polarRadiusTicks', group: 'polar', label: 'Place radius ticks', keys: ['R'], tool: 'polar' },
  { id: 'polarAngleTicks', group: 'polar', label: 'Place angle ticks', keys: ['A'], tool: 'polar' },
  { id: 'polarDetect', group: 'polar', label: 'Detect slices', keys: ['D'], tool: 'polar' },
  { id: 'polarBoundary', group: 'polar', label: 'Add slice boundaries', keys: ['S'], tool: 'polar' },
  { id: 'polarAddPoints', group: 'polar', label: 'Add points', keys: ['P'], tool: 'polar' },
  { id: 'polarPickColor', group: 'polar', label: 'Pick series color', keys: ['I'], tool: 'polar' },
];
// Keys with a fixed meaning: cancel, pan, and finishing or editing a polygon.
export const RESERVED_KEYS = ['Escape', 'Space', 'Enter', 'Backspace', 'Delete', 'Tab'];

export const MATCHING_DEFAULTS: Record<ToolKind, MatchingSettings> = {
  heatmap: { distance: 'de2000', maxDeltaE: 10 },
  // IVIS photos carry JPEG color noise up to about chroma 20 (see project.ts).
  roi: { distance: 'de2000', maxDeltaE: 20, grayChroma: 20 },
  map: { distance: 'de2000', maxDeltaE: 10 },
  // (not used yet: the Plot tool reads no colors; kept so every tool has matching settings)
  plot: { distance: 'de2000', maxDeltaE: 12 },
  polar: { distance: 'de2000', maxDeltaE: 12 },
};

// Overlay colors drawn over figures, as #rrggbb. A palette is a list: items
// (ROI regions, map profiles) take its colors in turn. Translucent layers
// keep their own opacity. `group` is the section in the Settings dialog.
export const COLOR_GROUPS: SettingsGroup[] = [
  { id: 'common', label: 'All tools' },
  { id: 'roi', label: 'ROI' },
  { id: 'map', label: 'Map' },
];
export const COLOR_ITEMS: ColorItem[] = [
  { id: 'grid', group: 'common', label: 'Grid and plot area', value: '#e22bd0' },
  { id: 'bar', group: 'common', label: 'Colorbar and its ticks', value: '#f29900' },
  { id: 'flag', group: 'common', label: 'Flagged heatmap cells', value: '#ff3b30' },
  { id: 'highlight', group: 'common', label: 'Highlight (hovered cell, first polygon point)', value: '#ffd400' },
  { id: 'scale', group: 'common', label: 'Scale bar', value: '#22d3ee' },
  {
    id: 'roiPalette',
    group: 'roi',
    label: 'Regions',
    value: ['#00e5ff', '#ffd400', '#7cff4f', '#ff6ad5', '#ff8c1a', '#b18cff', '#ffffff', '#4fa3ff'],
  },
  { id: 'roiDraft', group: 'roi', label: 'Region being drawn', value: '#00e5ff' },
  { id: 'roiSignal', group: 'roi', label: 'Signal mask (Show signal)', value: '#ff00c8' },
  { id: 'roiFlagged', group: 'roi', label: 'Flagged pixels in the mask', value: '#ff2828' },
  { id: 'axisX', group: 'map', label: 'X-axis ticks', value: '#7cff4f' },
  { id: 'axisY', group: 'map', label: 'Y-axis ticks', value: '#ffd400' },
  {
    id: 'profilePalette',
    group: 'map',
    label: 'Profiles',
    value: ['#00c2e0', '#e040a0', '#f59f00', '#40c057', '#845ef7'],
  },
  { id: 'trace', group: 'map', label: 'Traced profile sample', value: '#ffd400' },
  { id: 'mapFlag', group: 'map', label: 'Flagged values (Show flags)', value: '#ff2828' },
  { id: 'mapHigh', group: 'map', label: 'At the high end of the colorbar (Show flags)', value: '#ff00c8' },
  { id: 'mapLow', group: 'map', label: 'At the low end of the colorbar (Show flags)', value: '#00e5ff' },
];
export const COLOR_DEFAULTS = Object.fromEntries(COLOR_ITEMS.map((c) => [c.id, structuredClone(c.value)]));

const hexColor = (v: unknown) =>
  typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : null;

// [r, g, b] of a #rrggbb color.
export function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Apps in the order of the navigation bar. The defaults are also in the HTML of both pages (hidden links).
export const APPS: AppItem[] = [
  { id: 'heatmap', label: 'Heatmap', title: 'One value per grid cell', on: true },
  { id: 'roi', label: 'ROI', title: 'Signal inside regions of interest', on: true },
  { id: 'map', label: 'Map', title: 'Near-continuous images and line profiles', on: true },
  { id: 'plot', label: 'Plot', title: 'Bar, box, scatter and line plots', on: false },
  { id: 'polar', label: 'Polar', title: 'Pies, donuts and polar scatter plots', on: false },
];
const defaultApps = () => Object.fromEntries(APPS.map((a) => [a.id, a.on])) as Settings['apps'];

// The zoom (loupe) and crosshair; bounds keep the zoom useful and on screen.
export const VIEW_DEFAULTS: ViewSettings = { zoom: 4, zoomSize: 200, zoomCrosshair: true, crosshairWidth: 1 };
export const VIEW_LIMITS = {
  zoom: [2, 32],
  zoomSize: [64, 400],
  crosshairWidth: [1, 5],
} as const satisfies Record<string, readonly [number, number]>;

// mode: "agent" (the LLM does everything) or "decision" (the LLM asks a
// decision model, agent/decide.ts); `decision` is that model's id.
const AGENT_DEFAULTS: AgentSettings = {
  key: '',
  rememberKey: false,
  minConfidence: 0.9,
  maxSteps: 80,
  base: '',
  llm: '',
  labels: '',
  prompt: '',
  labelsPrompt: '',
  mode: 'decision',
  decision: '',
  decisionPrompt: '',
  chartPrompts: { plot: { agent: '', decision: '' }, polar: { agent: '', decision: '' } },
  snap: true,
  plotKinds: ['bar', 'scatter', 'line'],
};

export function defaultSettings(): Settings {
  return {
    agent: structuredClone(AGENT_DEFAULTS),
    matching: structuredClone(MATCHING_DEFAULTS),
    plot: { snap: true },
    view: { ...VIEW_DEFAULTS },
    apps: defaultApps(),
    hotkeys: Object.fromEntries(HOTKEY_ACTIONS.map((a) => [a.id, [...a.keys]])),
    colors: structuredClone(COLOR_DEFAULTS),
  };
}

const num = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v.trim() : fallback);

// Settings from any JSON-ish input; missing or bad values fall back to the defaults.
export function normalizeSettings(raw: Raw): Settings {
  const out = defaultSettings();
  if (!raw || typeof raw !== 'object') return out;
  const a = raw.agent || {};
  const d = out.agent;
  out.agent = {
    key: str(a.key),
    rememberKey: typeof a.rememberKey === 'boolean' ? a.rememberKey : d.rememberKey,
    minConfidence: num(a.minConfidence, 0, 1, d.minConfidence),
    maxSteps: Math.round(num(a.maxSteps, 5, 400, d.maxSteps)),
    base: str(a.base),
    llm: str(a.llm),
    labels: str(a.labels),
    // Custom prompts; empty means the built-in one.
    prompt: str(a.prompt),
    labelsPrompt: str(a.labelsPrompt),
    mode: a.mode === 'agent' || a.mode === 'decision' ? a.mode : d.mode,
    decision: str(a.decision),
    decisionPrompt: str(a.decisionPrompt),
    chartPrompts: {
      plot: { agent: str(a.chartPrompts?.plot?.agent), decision: str(a.chartPrompts?.plot?.decision) },
      polar: { agent: str(a.chartPrompts?.polar?.agent), decision: str(a.chartPrompts?.polar?.decision) },
    },
    snap: typeof a.snap === 'boolean' ? a.snap : d.snap,
    // Known kinds in their usual order; an empty list falls back to all (the agent would have nothing to do).
    plotKinds: Array.isArray(a.plotKinds)
      ? (['bar', 'scatter', 'line'] as const).filter((k) => a.plotKinds.includes(k))
      : [...d.plotKinds],
  };
  if (!out.agent.plotKinds.length) out.agent.plotKinds = [...d.plotKinds];
  for (const [kind, defs] of Object.entries(MATCHING_DEFAULTS) as [ToolKind, MatchingSettings][]) {
    const m = raw.matching?.[kind] || {};
    const t = out.matching[kind];
    t.distance = m.distance === 'de76' || m.distance === 'de2000' ? m.distance : defs.distance;
    t.maxDeltaE = num(m.maxDeltaE, 0, 1000, defs.maxDeltaE);
    if ('grayChroma' in defs) t.grayChroma = num(m.grayChroma, 0, 60, defs.grayChroma as number);
  }
  out.plot.snap = raw.plot?.snap !== false;
  const v = raw.view || {};
  for (const key of ['zoom', 'zoomSize', 'crosshairWidth'] as const) {
    const [lo, hi] = VIEW_LIMITS[key];
    out.view[key] = num(v[key], lo, hi, VIEW_DEFAULTS[key]);
  }
  out.view.zoomSize = Math.round(out.view.zoomSize);
  out.view.zoomCrosshair = v.zoomCrosshair !== false;
  for (const { id } of APPS) {
    const on = raw.apps?.[id];
    if (typeof on === 'boolean') out.apps[id] = on;
  }
  // With every app off there would be nothing to open.
  if (!Object.values(out.apps).some(Boolean)) out.apps = defaultApps();
  const hk = raw.hotkeys || {};
  for (const action of HOTKEY_ACTIONS) {
    const keys = hk[action.id];
    if (!Array.isArray(keys)) continue;
    out.hotkeys[action.id] = [...new Set(keys.map(normalizeCombo).filter(Boolean))];
  }
  const colors = raw.colors || {};
  for (const item of COLOR_ITEMS) {
    const v = colors[item.id];
    if (Array.isArray(item.value)) {
      // A palette keeps its length; bad or missing entries take the default.
      if (Array.isArray(v)) out.colors[item.id] = item.value.map((d, i) => hexColor(v[i]) ?? d);
    } else if (hexColor(v)) out.colors[item.id] = hexColor(v) as string;
  }
  return out;
}

// ---------------------------------------------------------------- hotkeys

const MODIFIERS = ['Mod', 'Alt', 'Shift'];

// Canonical form of a combo: modifiers in a fixed order, letters upper case.
// Returns '' for a combo that cannot be a hotkey.
export function normalizeCombo(combo: unknown): string {
  if (typeof combo !== 'string') return '';
  // "Mod++" is Mod and the plus key.
  const parts = combo.trim().split(/\+(?=.)/);
  const key = parts.pop() as string;
  const mods = new Set<string | undefined>(
    parts.map(
      (p) =>
        ({ ctrl: 'Mod', cmd: 'Mod', meta: 'Mod', mod: 'Mod', alt: 'Alt', option: 'Alt', shift: 'Shift' })[
          p.toLowerCase()
        ],
    ),
  );
  if (mods.has(undefined) || !key) return '';
  const k = key.length === 1 ? key.toUpperCase() : key === ' ' ? 'Space' : key;
  if (RESERVED_KEYS.includes(k) && !mods.size) return '';
  return [...MODIFIERS.filter((m) => mods.has(m)), k].join('+');
}

// Whether the browser runs on macOS or iOS, where ⌘ is the command key.
// `nav` is navigator (passed in, so this stays testable).
export function isMacPlatform(
  nav: { userAgentData?: { platform?: string }; platform?: string; userAgent?: string } | null | undefined,
) {
  const platform = nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || '';
  return /Mac|iPhone|iPad|iPod/i.test(platform);
}

// Combo of a keydown event, or '' for a key that is not a hotkey (a lone
// modifier). Mod is ⌘ on a Mac and Ctrl elsewhere; the other key of the
// pair (Control on a Mac, the Windows key) belongs to the system, so chords
// with it are no hotkeys. Shift only counts for letters and named keys,
// since for other characters it changes the character itself ("+" is
// Shift and "=" on many keyboards).
export function comboFromEvent(
  e: Pick<KeyboardEvent, 'key'> & Partial<Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>>,
  mac = false,
) {
  let key = e.key;
  if (!key || ['Control', 'Meta', 'OS', 'Alt', 'AltGraph', 'Shift', 'CapsLock', 'Dead', 'Unidentified'].includes(key))
    return '';
  if (mac ? e.ctrlKey : e.metaKey) return '';
  // Alt changes the character on a Mac (Alt+G types ©), and other keyboard
  // layouts type other letters (Cyrillic, Greek); take the name of letter
  // and digit keys from their position then, as on a US keyboard.
  const code = /^(?:Key([A-Z])|Digit(\d))$/.exec(e.code || '');
  if (code && (e.altKey || (key.length === 1 && !/^[\x20-\x7e]$/.test(key)))) key = code[1] || code[2];
  if (key === ' ') key = 'Space';
  const letter = /^[a-z]$/i.test(key);
  const mods = [];
  if (mac ? e.metaKey : e.ctrlKey) mods.push('Mod');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey && (letter || key.length > 1)) mods.push('Shift');
  return [...mods, key.length === 1 ? key.toUpperCase() : key].join('+');
}

// Whether two actions can be active at the same time, so they cannot share
// a key: actions of different tools can.
function hotkeysOverlap(a: string, b: string) {
  const ta = HOTKEY_ACTIONS.find((x) => x.id === a)?.tool ?? null;
  const tb = HOTKEY_ACTIONS.find((x) => x.id === b)?.tool ?? null;
  return !ta || !tb || ta === tb;
}

// Id of the action bound to a combo, or null. With `tool`, actions of other
// tools are skipped; without it, the first match counts.
export function findHotkey(
  hotkeys: Record<string, string[]> | null | undefined,
  combo: string,
  tool: ToolKind | null = null,
) {
  if (!combo) return null;
  for (const [id, keys] of Object.entries(hotkeys || {})) {
    if (!keys.includes(combo)) continue;
    const only = HOTKEY_ACTIONS.find((a) => a.id === id)?.tool ?? null;
    if (!tool || !only || only === tool) return id;
  }
  return null;
}

// Ids of other actions bound to combo that would clash with action `id`.
export function hotkeyClashes(hotkeys: Record<string, string[]> | null | undefined, combo: string, id: string) {
  return Object.entries(hotkeys || {})
    .filter(([other, keys]) => other !== id && keys.includes(combo) && hotkeysOverlap(id, other))
    .map(([other]) => other);
}

const KEY_NAMES: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Space: 'Space',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
};
// A Mac keyboard labels some keys with symbols; its "delete" key is Backspace.
const MAC_KEY_NAMES: Record<string, string> = {
  ...KEY_NAMES,
  Backspace: '⌫',
  Delete: '⌦',
  Enter: '↩',
  Escape: 'esc',
  Tab: '⇥',
};
// Human-readable combo: "Ctrl+Shift+Z", or "⇧⌘Z" on a Mac (Apple's
// modifier order: ⌥ ⇧ ⌘).
export function formatCombo(combo: string, mac = false) {
  const parts = combo.split(/\+(?=.)/);
  const key = parts.pop() as string;
  if (mac)
    return (
      ['Alt', 'Shift', 'Mod']
        .filter((m) => parts.includes(m))
        .map((m) => ({ Mod: '⌘', Alt: '⌥', Shift: '⇧' })[m])
        .join('') + (MAC_KEY_NAMES[key] || key)
    );
  return [...parts.map((m) => (m === 'Mod' ? 'Ctrl' : m)), KEY_NAMES[key] || key].join('+');
}

// Tooltip and key cap of a button bound to hotkeys. `base` is the button's
// data-title: "Description. Shortcut: {key}" puts the keys where {key} is, any
// other text gets them in parentheses. With no key bound, the "Shortcut: {key}"
// part goes away. `key` is the first combo, for the key cap.
export function hotkeyTitle(base: string, combos: string[], label: (combo: string) => string) {
  const key = combos.length ? label(combos[0]) : '';
  const keys = combos.map(label).join(' or ');
  const title = base.includes('{key}')
    ? keys
      ? base.replace('{key}', keys)
      : base.replace(/\s*\(?Shortcut:\s*\{key\}\)?|\s*[:(]?\s*\{key\}\)?/, '')
    : keys
      ? `${base} (${keys})`
      : base;
  return { title, key };
}

// ---------------------------------------------------------------- file

// JSON of a settings file. The API key is only included when asked for.
export function serializeSettings(settings: Settings, { includeKey = false }: { includeKey?: boolean } = {}) {
  const s = normalizeSettings(settings);
  const agent: Partial<AgentSettings> = { ...s.agent };
  if (!includeKey) {
    delete agent.key;
    delete agent.rememberKey;
  }
  return { schema: SETTINGS_SCHEMA, version: SETTINGS_VERSION, exportedAt: new Date().toISOString(), ...s, agent };
}

// Settings from a settings file's JSON. `hasKey` tells whether the file
// carried an API key; without one mergeImport keeps the current key.
export function parseSettings(json: Raw) {
  if (!json || typeof json !== 'object' || (json.schema !== SETTINGS_SCHEMA && json.schema !== OLD_SETTINGS_SCHEMA))
    throw new Error('Not a ColorDigitizer settings file.');
  if (json.version > SETTINGS_VERSION)
    throw new Error(`Settings version ${json.version} is newer than this app understands (${SETTINGS_VERSION}).`);
  return {
    settings: normalizeSettings(json),
    hasKey: typeof json.agent?.key === 'string' && json.agent.key.trim() !== '',
  };
}

// What an import applies. The key and the API base URL belong together, since every request sends the key to that
// URL: a file without a key changes neither, or a file from someone else could have the user's key sent to their
// server. `skippedBase` is the file's URL when it was left out and differs from the one in use.
export function mergeImport(cur: AgentSettings, { settings, hasKey }: { settings: Settings; hasKey: boolean }) {
  if (hasKey) return { next: settings, skippedBase: '' };
  const { key, rememberKey, base } = cur;
  const theirs = settings.agent.base;
  return {
    next: { ...settings, agent: { ...settings.agent, key, rememberKey, base } },
    skippedBase: theirs === base ? '' : theirs,
  };
}

export async function buildSettingsZip(JSZip: typeof JSZipType, settings: Settings, opts?: { includeKey?: boolean }) {
  const zip = new JSZip();
  zip.file(SETTINGS_FILE, JSON.stringify(serializeSettings(settings, opts), null, 2));
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

// Reads a settings zip, or a bare settings.json.
export async function readSettingsFile(JSZip: typeof JSZipType, blob: Blob, name = '') {
  let text: string;
  if (/\.json$/i.test(name)) text = await blob.text();
  else {
    const zip = await JSZip.loadAsync(blob);
    const entry = zip.file(SETTINGS_FILE) || zip.file(/(^|\/)settings\.json$/)[0];
    if (!entry) throw new Error(`No ${SETTINGS_FILE} in the zip.`);
    text = await entry.async('string');
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${SETTINGS_FILE} is not valid JSON.`);
  }
  return parseSettings(json);
}
