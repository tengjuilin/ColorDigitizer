// App settings (extract/settings/settings.ts): the agent connection, matching
// defaults per tool, hotkeys, overlay colors and the apps shown. They belong to the user, not
// to a figure, and live in localStorage and settings zips.

import type { PlotKind } from './chart.ts';
import type { DistanceName } from './image.ts';
import type { ToolKind } from './project.ts';

/** "agent": the LLM does everything; "decision": the LLM asks a decision model (agent/decide.ts). */
export type AgentMode = 'agent' | 'decision';

/** Agent card settings; empty strings mean the built-in default. */
export interface AgentSettings {
  key: string;
  /** Keep the key in localStorage. */
  rememberKey: boolean;
  minConfidence: number;
  maxSteps: number;
  /** API base URL (a local proxy), or ''. */
  base: string;
  llm: string;
  /** Model of Read labels with AI. */
  labels: string;
  prompt: string;
  labelsPrompt: string;
  mode: AgentMode;
  /** Decision model id. */
  decision: string;
  decisionPrompt: string;
  /** Plot and Polar agents' custom prompts (agent only, decision); `prompt` and `decisionPrompt` are Heatmap's. */
  chartPrompts: Record<'plot' | 'polar', { agent: string; decision: string }>;
  /** Snap the points the Plot and Polar agents give onto the chart (API calls can still say snap: false). */
  snap: boolean;
  /** Plot types the Plot agent extracts. */
  plotKinds: PlotKind[];
}

/** Matching defaults of one tool; only the ROI tool has grayChroma. */
export interface MatchingSettings {
  distance: DistanceName;
  maxDeltaE: number;
  grayChroma?: number;
}

/** Plot tool settings. */
export interface PlotToolSettings {
  /** Move clicked axis points onto the nearest tick mark (Alt places a point where clicked). */
  snap: boolean;
}

/** The zoom that follows the pointer while placing or dragging points (the loupe), and the crosshair lines. */
export interface ViewSettings {
  /** Magnification of the zoom (screen px per page px). */
  zoom: number;
  /** Diameter of the zoom, screen px. */
  zoomSize: number;
  /** Crosshair lines through the middle of the zoom. */
  zoomCrosshair: boolean;
  /** Width of the crosshair lines (the zoom's and the view's), screen px. */
  crosshairWidth: number;
}

/** Overlay color: #rrggbb, or a palette that items take in turn. */
export type ColorValue = string | string[];

export interface Settings {
  agent: AgentSettings;
  matching: Record<ToolKind, MatchingSettings>;
  plot: PlotToolSettings;
  view: ViewSettings;
  /** Apps shown in the navigation bar and on the landing page; at least one is on. */
  apps: Record<ToolKind, boolean>;
  /** Action id → combos such as "G" or "Mod+Shift+Z". */
  hotkeys: Record<string, string[]>;
  /** COLOR_ITEMS id → color. */
  colors: Record<string, ColorValue>;
}

/** A section of the Settings dialog (HOTKEY_GROUPS, COLOR_GROUPS). */
export interface SettingsGroup {
  id: string;
  label: string;
}

/** A hotkey action (HOTKEY_ACTIONS). `tool` limits it to one tool; `always` runs it before a file is open. */
export interface HotkeyAction {
  id: string;
  group: string;
  label: string;
  keys: string[];
  tool?: ToolKind;
  always?: boolean;
}

/** An app of the navigation bar (APPS); `on` is the default. */
export interface AppItem {
  id: ToolKind;
  label: string;
  title: string;
  on: boolean;
}

/** An overlay color (COLOR_ITEMS); `value` is the default. */
export interface ColorItem {
  id: string;
  group: string;
  label: string;
  value: ColorValue;
}

/** What setupSettings (settings-dialog.ts) returns to the Agent card and the label reader. */
export interface SettingsUi {
  get: () => Settings;
  save: () => void;
  open: (tab?: string) => void;
  /** Returns the function that removes the listener. */
  onChange: (fn: () => void) => () => void;
}

/** What the React UI needs from the settings dialog (useSettings): the object and its change notifications. */
export type SettingsSource = Pick<SettingsUi, 'get' | 'onChange'>;
