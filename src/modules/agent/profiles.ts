// The agent per tool: which tools its LLM gets, its prompts, which panels belong to a run, and its decision-mode
// tools. runner.ts runs any profile; the Agent card picks the one of the active tool. The Heatmap profile is the
// agent as it was before Plot and Polar had one (same prompts and tools, byte for byte).

import type {
  ActionSpec,
  ColorDigitizerApi,
  DecideFn,
  DecisionTools,
  LlmTool,
  Panel,
  PanelSnapshot,
  PlotKind,
  RunUsage,
  Workspace,
} from '@/shared/types/index.ts';
import { checkChart } from './chart-check.ts';
import {
  chartDecisionLlmTools,
  PLOT_DECISION_LLM_ACTIONS,
  POLAR_DECISION_LLM_ACTIONS,
  POLAR_DECISION_PROMPT,
  plotDecisionPrompt,
} from './decide/chart.ts';
import { DECISION_LLM_ACTIONS, DECISION_SYSTEM_PROMPT, decisionLlmTools, panelBrief } from './decide.ts';
import { createDecisionTools } from './decision-tools.ts';
import { createChartDecisionTools } from './decision-tools-chart.ts';
import { AGENT_SYSTEM_PROMPT, LLM_ACTIONS, llmTools, panelStarted, RUNNER_TOOLS } from './llm.ts';
import {
  chartRunnerTools,
  PLOT_LLM_ACTIONS,
  POLAR_LLM_ACTIONS,
  POLAR_SYSTEM_PROMPT,
  plotSystemPrompt,
} from './prompts/chart.ts';
import { focusText } from './run-messages.ts';
import type { RenderViewFn } from './runner.ts';

export type AgentTool = 'heatmap' | 'plot' | 'polar';
export const AGENT_TOOL_KINDS: readonly AgentTool[] = ['heatmap', 'plot', 'polar'];

/** What a profile's decision tools get from the runner. */
export interface DecisionDeps {
  renderView: RenderViewFn;
  decide: DecideFn;
  model?: string;
  usage: RunUsage;
  signal?: AbortSignal;
  /** Back to the run's own page and panel after a wait (runner.ts). */
  stay?: () => Promise<void>;
  kinds: readonly PlotKind[];
}

export interface AgentProfile {
  tool: AgentTool;
  /** What the agent extracts, in the runner's texts. */
  thing: string;
  llmActions: readonly string[];
  runnerTools: Record<string, ActionSpec>;
  systemPrompt: (kinds: readonly PlotKind[]) => string;
  llmTools: () => LlmTool[];
  decision: {
    actions: readonly string[];
    prompt: (kinds: readonly PlotKind[]) => string;
    llmTools: () => LlmTool[];
    create: (ws: Workspace, api: ColorDigitizerApi, deps: DecisionDeps) => DecisionTools;
  } | null;
  /** Whether a panel has been worked on (finishCheck counts started panels). */
  started: (p: Panel) => boolean;
  /** Whether a panel of this tool belongs to a run that extracts `kinds`. */
  inRun: (p: Panel, kinds: readonly PlotKind[]) => boolean;
  /** The active panel as tool results show it. */
  brief: (p: PanelSnapshot | undefined, decisionMode: boolean) => unknown;
  focusText: (target: PanelSnapshot | null | undefined, note: string | undefined, decisionMode: boolean) => string;
}

const HEATMAP: AgentProfile = {
  tool: 'heatmap',
  thing: 'heatmap',
  llmActions: LLM_ACTIONS,
  runnerTools: RUNNER_TOOLS,
  systemPrompt: () => AGENT_SYSTEM_PROMPT,
  llmTools: () => llmTools(),
  decision: {
    actions: DECISION_LLM_ACTIONS,
    prompt: () => DECISION_SYSTEM_PROMPT,
    llmTools: decisionLlmTools,
    create: (ws, api, deps) => createDecisionTools(ws, api, deps),
  },
  started: panelStarted,
  inRun: () => true,
  brief: (p, decisionMode) => (decisionMode ? panelBrief(p) : p),
  focusText,
};

// A chart panel is started once it has calibration or series; the snapshot's plot / polar block is its brief.
const chartFocus =
  (tool: 'plot' | 'polar') =>
  (target: PanelSnapshot | null | undefined, note: string | undefined): string => {
    if (!target) return '';
    return `\n\nThis is a redo. Panel "${target.name}" (id ${target.id}) was rejected${note ? ` with the note: "${note}"` : ''}. Its current state: ${JSON.stringify(target[tool])}. Do not add panels. select_panel it, find what is wrong, fix it, check with overlays and check_chart, then finish.`;
  };

const chartBrief = (tool: 'plot' | 'polar') => (p: PanelSnapshot | undefined) =>
  p ? { id: p.id, name: p.name, page: p.page, ready: p.ready, problem: p.problem, [tool]: p[tool] } : null;

const PLOT: AgentProfile = {
  tool: 'plot',
  thing: 'chart',
  llmActions: PLOT_LLM_ACTIONS,
  runnerTools: chartRunnerTools('plot'),
  systemPrompt: plotSystemPrompt,
  llmTools: () => llmTools(PLOT_LLM_ACTIONS, chartRunnerTools('plot')),
  decision: {
    actions: PLOT_DECISION_LLM_ACTIONS,
    prompt: plotDecisionPrompt,
    llmTools: () => chartDecisionLlmTools('plot'),
    create: (ws, api, deps) => createChartDecisionTools('plot', ws, api, deps),
  },
  started: (p) => p.plot.series.length + p.plot.points.length + p.plot.value.points.length + p.plot.x.points.length > 0,
  inRun: (p, kinds) => kinds.includes(p.plot.kind),
  brief: chartBrief('plot'),
  focusText: chartFocus('plot'),
};

const POLAR: AgentProfile = {
  tool: 'polar',
  thing: 'chart',
  llmActions: POLAR_LLM_ACTIONS,
  runnerTools: chartRunnerTools('polar'),
  systemPrompt: () => POLAR_SYSTEM_PROMPT,
  llmTools: () => llmTools(POLAR_LLM_ACTIONS, chartRunnerTools('polar')),
  decision: {
    actions: POLAR_DECISION_LLM_ACTIONS,
    prompt: () => POLAR_DECISION_PROMPT,
    llmTools: () => chartDecisionLlmTools('polar'),
    create: (ws, api, deps) => createChartDecisionTools('polar', ws, api, deps),
  },
  started: (p) => !!p.polar.center || p.polar.series.length > 0,
  inRun: (p) => p.polar.kind === 'pie' || p.polar.kind === 'polar-scatter',
  brief: chartBrief('polar'),
  focusText: chartFocus('polar'),
};

export const AGENT_PROFILES: Record<AgentTool, AgentProfile> = { heatmap: HEATMAP, plot: PLOT, polar: POLAR };

/** A chart panel's checks in one line, for tool results. */
export const chartCheckText = (p: Panel) => {
  const c = checkChart(p);
  return c.ok
    ? `OK.${c.notes.length ? ` Notes: ${c.notes.join(' ')}` : ''}`
    : `Problems: ${c.problems.join(' ')}${c.notes.length ? ` Notes: ${c.notes.join(' ')}` : ''}`;
};
