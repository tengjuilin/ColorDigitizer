import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { test } from 'vitest';
import {
  buildSettingsZip,
  COLOR_DEFAULTS,
  COLOR_ITEMS,
  comboFromEvent,
  defaultSettings,
  findHotkey,
  formatCombo,
  HOTKEY_ACTIONS,
  HOTKEY_GROUPS,
  hexToRgb,
  hotkeyClashes,
  hotkeyTitle,
  isMacPlatform,
  mergeImport,
  normalizeCombo,
  normalizeSettings,
  parseSettings,
  readSettingsFile,
  serializeSettings,
  VIEW_DEFAULTS,
} from '@/shared/settings/settings.ts';

// Tool-scoped actions may share a key with another tool's (X adds x ticks in Map and in Plot); a key of an
// action for every tool must be unique, and so must the keys within one tool.
test('default hotkeys are unique per tool and canonical', () => {
  const global = HOTKEY_ACTIONS.filter((a) => !a.tool).flatMap((a) => a.keys);
  const tools = [...new Set(HOTKEY_ACTIONS.map((a) => a.tool).filter(Boolean))];
  for (const tool of tools) {
    const keys = [...global, ...HOTKEY_ACTIONS.filter((a) => a.tool === tool).flatMap((a) => a.keys)];
    assert.equal(new Set(keys).size, keys.length, String(tool));
  }
  for (const k of HOTKEY_ACTIONS.flatMap((a) => a.keys)) assert.equal(normalizeCombo(k), k);
});

test('normalizeSettings fills defaults and clamps bad values', () => {
  assert.deepEqual(normalizeSettings(null), defaultSettings());
  const s = normalizeSettings({
    agent: { minConfidence: 3, maxSteps: 2.4, base: ' http://localhost:8787/api/v1 ', key: 7 },
    matching: { heatmap: { distance: 'bogus', maxDeltaE: 5 }, roi: { grayChroma: -4 } },
    hotkeys: { grid: ['shift+g', 'nonsense+x', 'Escape'], unknownAction: ['Q'] },
  });
  assert.equal(s.agent.minConfidence, 1);
  assert.equal(s.agent.maxSteps, 5);
  assert.equal(s.agent.base, 'http://localhost:8787/api/v1');
  assert.equal(s.agent.key, '');
  assert.deepEqual(s.matching.heatmap, { distance: 'de2000', maxDeltaE: 5 });
  assert.equal(s.matching.roi.grayChroma, 0);
  assert.equal(s.matching.roi.maxDeltaE, 20);
  assert.deepEqual(s.hotkeys.grid, ['Shift+G']);
  assert.equal('unknownAction' in s.hotkeys, false);
  assert.deepEqual(s.hotkeys.fit, ['F']);
});

test('normalizeSettings clamps the zoom and crosshair', () => {
  const s = normalizeSettings({ view: { zoom: 100, zoomSize: 99.6, zoomCrosshair: false, crosshairWidth: 'x' } });
  assert.deepEqual(s.view, { zoom: 32, zoomSize: 100, zoomCrosshair: false, crosshairWidth: 1 });
  assert.deepEqual(normalizeSettings({}).view, VIEW_DEFAULTS);
});

test('normalizeSettings: Plot and Polar are off by default, and one app is always on', () => {
  const defaults = { heatmap: true, roi: true, map: true, plot: false, polar: false };
  assert.deepEqual(normalizeSettings({}).apps, defaults);
  assert.deepEqual(normalizeSettings({ apps: { roi: false, plot: true, polar: 'yes' } }).apps, {
    ...defaults,
    roi: false,
    plot: true,
  });
  assert.deepEqual(normalizeSettings({ apps: { heatmap: false, roi: false, map: false } }).apps, defaults);
});

test('normalizeCombo orders modifiers and refuses fixed keys', () => {
  assert.equal(normalizeCombo('shift+ctrl+z'), 'Mod+Shift+Z');
  assert.equal(normalizeCombo('Cmd++'), 'Mod++');
  assert.equal(normalizeCombo('+'), '+');
  assert.equal(normalizeCombo('Escape'), '');
  assert.equal(normalizeCombo('Space'), '');
  assert.equal(normalizeCombo('Mod+Enter'), 'Mod+Enter');
  assert.equal(normalizeCombo('Hyper+K'), '');
});

test('comboFromEvent reads keydown events', () => {
  assert.equal(comboFromEvent({ key: 'g' }), 'G');
  assert.equal(comboFromEvent({ key: 'G', shiftKey: true }), 'Shift+G');
  // Mod is Ctrl on Windows and Linux, ⌘ on a Mac; the other one is the system's.
  assert.equal(comboFromEvent({ key: 'z', ctrlKey: true, shiftKey: true }), 'Mod+Shift+Z');
  assert.equal(comboFromEvent({ key: 'z', metaKey: true, shiftKey: true }, true), 'Mod+Shift+Z');
  assert.equal(comboFromEvent({ key: 'z', metaKey: true }), '');
  assert.equal(comboFromEvent({ key: 'z', ctrlKey: true }, true), '');
  // Other layouts: a Cyrillic key in the place of C is C.
  assert.equal(comboFromEvent({ key: 'с', code: 'KeyC', ctrlKey: true }), 'Mod+C');
  // Shift is part of the character for "+".
  assert.equal(comboFromEvent({ key: '+', shiftKey: true }), '+');
  // Alt+G types © on a Mac; the key's position names it.
  assert.equal(comboFromEvent({ key: '©', code: 'KeyG', altKey: true }), 'Alt+G');
  assert.equal(comboFromEvent({ key: 'ArrowLeft', shiftKey: true }), 'Shift+ArrowLeft');
  assert.equal(comboFromEvent({ key: 'Shift', shiftKey: true }), '');
});

test('findHotkey and formatCombo', () => {
  const { hotkeys } = defaultSettings();
  assert.equal(findHotkey(hotkeys, 'Mod+Y'), 'redo');
  assert.equal(findHotkey(hotkeys, '='), 'zoomIn');
  assert.equal(findHotkey(hotkeys, 'Q'), null);
  assert.equal(formatCombo('Mod+Shift+Z'), 'Ctrl+Shift+Z');
  assert.equal(formatCombo('Mod+Shift+Z', true), '⇧⌘Z');
  assert.equal(formatCombo('Mod+Alt+Shift+K', true), '⌥⇧⌘K');
  assert.equal(formatCombo('Backspace', true), '⌫');
  assert.equal(isMacPlatform({ userAgentData: { platform: 'macOS' } }), true);
  assert.equal(isMacPlatform({ platform: 'Win32' }), false);
  assert.equal(isMacPlatform({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }), true);
  assert.equal(formatCombo('ArrowLeft'), '←');
});

test('settings files leave out the key unless asked', () => {
  const s = defaultSettings();
  s.agent.key = 'sk-or-test';
  s.agent.rememberKey = true;
  const plain = serializeSettings(s);
  assert.equal('key' in plain.agent, false);
  assert.equal(parseSettings(JSON.parse(JSON.stringify(plain))).hasKey, false);
  const withKey = parseSettings(JSON.parse(JSON.stringify(serializeSettings(s, { includeKey: true }))));
  assert.equal(withKey.hasKey, true);
  assert.deepEqual(withKey.settings, s);
  assert.throws(() => parseSettings({ schema: 'colordigitizer-project' }), /Not a ColorDigitizer settings file/);
  assert.throws(() => parseSettings({ schema: 'colordigitizer-settings', version: 99 }), /newer/);
  // Saved before the rename from FigExtract Agents.
  assert.equal(parseSettings({ schema: 'figextract-settings', version: 1 }).hasKey, false);
});

test('an import without a key keeps the key and the URL it is sent to', () => {
  const cur = { ...defaultSettings().agent, key: 'mine', rememberKey: true, base: 'http://localhost:8787/api/v1' };
  const file = (agent: object) => parseSettings({ schema: 'colordigitizer-settings', version: 1, agent });
  const theirs = mergeImport(cur, file({ base: 'https://example.com/v1', maxSteps: 12 }));
  assert.equal(theirs.next.agent.key, 'mine');
  assert.equal(theirs.next.agent.rememberKey, true);
  assert.equal(theirs.next.agent.base, cur.base);
  assert.equal(theirs.next.agent.maxSteps, 12);
  assert.equal(theirs.skippedBase, 'https://example.com/v1');
  // Also before a key is typed: it would go to that server later.
  assert.equal(mergeImport(defaultSettings().agent, file({ base: 'https://example.com/v1' })).next.agent.base, '');
  assert.equal(mergeImport(cur, file({ base: cur.base })).skippedBase, '');
  assert.equal(mergeImport(cur, file({})).next.agent.base, cur.base);
  // With a key of its own, the file brings both.
  const pair = mergeImport(cur, file({ key: 'other', base: 'https://example.com/v1' }));
  assert.equal(pair.next.agent.key, 'other');
  assert.equal(pair.next.agent.base, 'https://example.com/v1');
  assert.equal(pair.skippedBase, '');
});

test('settings zip round-trips', async () => {
  const s = defaultSettings();
  s.agent.maxSteps = 12;
  s.matching.roi.grayChroma = 15;
  s.hotkeys.grid = ['Alt+G'];
  s.hotkeys.fit = [];
  const blob = await buildSettingsZip(JSZip, s);
  const back = await readSettingsFile(JSZip, blob);
  assert.equal(back.hasKey, false);
  assert.deepEqual(back.settings, s);
  const json = new Blob([JSON.stringify(serializeSettings(s))]);
  assert.deepEqual((await readSettingsFile(JSZip, json, 'settings.json')).settings, s);
});

test('hotkeys are grouped and tools may share keys', () => {
  const groups = new Set(HOTKEY_GROUPS.map((g) => g.id));
  for (const a of HOTKEY_ACTIONS) assert.ok(groups.has(a.group), `${a.id} has a known group`);
  // A ROI and a Map action on the same key: each tool finds its own.
  const hotkeys = { ...defaultSettings().hotkeys, ellipse: ['X'] };
  assert.equal(findHotkey(hotkeys, 'X', 'roi'), 'ellipse');
  assert.equal(findHotkey(hotkeys, 'X', 'map'), 'xtick');
  assert.equal(findHotkey(hotkeys, 'X', 'heatmap'), null);
  // So they do not clash; a key of an action of every tool does.
  assert.deepEqual(hotkeyClashes(hotkeys, 'X', 'ellipse'), []);
  assert.deepEqual(hotkeyClashes(hotkeys, 'F', 'xtick'), ['fit']);
  assert.deepEqual(hotkeyClashes(hotkeys, 'L', 'fit'), ['profile']);
});

test('colors default, normalize and round-trip', () => {
  const d = defaultSettings();
  assert.equal(d.colors.grid, '#e22bd0');
  assert.equal(d.colors.roiPalette.length, 8);
  for (const item of COLOR_ITEMS) assert.deepEqual(d.colors[item.id], COLOR_DEFAULTS[item.id]);
  const s = normalizeSettings({ colors: { grid: '#ABCDEF', bar: 'red', profilePalette: ['#000000', 'bad'] } });
  assert.equal(s.colors.grid, '#abcdef');
  assert.equal(s.colors.bar, COLOR_DEFAULTS.bar); // not #rrggbb
  assert.deepEqual(s.colors.profilePalette, ['#000000', ...COLOR_DEFAULTS.profilePalette.slice(1)]);
  assert.deepEqual(parseSettings(JSON.parse(JSON.stringify(serializeSettings(s)))).settings.colors, s.colors);
  assert.deepEqual(hexToRgb('#ff8001'), [255, 128, 1]);
});

test('custom agent prompts are kept, bad ones fall back to the built-in (empty)', () => {
  const s = normalizeSettings({ agent: { prompt: '  Find heatmaps.  ', labelsPrompt: 42 } });
  assert.equal(s.agent.prompt, 'Find heatmaps.');
  assert.equal(s.agent.labelsPrompt, '');
  assert.equal(defaultSettings().agent.prompt, '');
});

test('agent mode is "agent" or "decision", with an optional decision model', () => {
  assert.equal(defaultSettings().agent.mode, 'decision');
  const s = normalizeSettings({ agent: { mode: 'decision', decision: ' typesafe/jev-1.14 ', decisionPrompt: 7 } });
  assert.equal(s.agent.mode, 'decision');
  assert.equal(s.agent.decision, 'typesafe/jev-1.14');
  assert.equal(s.agent.decisionPrompt, '');
  assert.equal(normalizeSettings({ agent: { mode: 'agent' } }).agent.mode, 'agent');
  assert.equal(normalizeSettings({ agent: { mode: 'reviewer' } }).agent.mode, 'decision');
});

test('hotkeyTitle names the keys in the tooltip and gives the key cap', () => {
  const label = (c: string) => formatCombo(c);
  assert.deepEqual(hotkeyTitle('Shortcut: {key}', ['G'], label), { title: 'Shortcut: G', key: 'G' });
  assert.deepEqual(hotkeyTitle('Shortcut: {key}', ['G', 'Mod+K'], label), { title: 'Shortcut: G or Ctrl+K', key: 'G' });
  assert.deepEqual(hotkeyTitle('Place the grid', ['G'], label), { title: 'Place the grid (G)', key: 'G' });
  // No key bound: the placeholder goes, with its lead-in.
  assert.deepEqual(hotkeyTitle('Shortcut: {key}', [], label), { title: '', key: '' });
  assert.deepEqual(hotkeyTitle('Place the ends. Shortcut: {key}', [], label), { title: 'Place the ends.', key: '' });
  assert.deepEqual(hotkeyTitle('Place the ends. Shortcut: {key}', ['B'], label), {
    title: 'Place the ends. Shortcut: B',
    key: 'B',
  });
  assert.deepEqual(hotkeyTitle('Place the grid: {key}', [], label), { title: 'Place the grid', key: '' });
  assert.deepEqual(hotkeyTitle('Place the grid', [], label), { title: 'Place the grid', key: '' });
});
