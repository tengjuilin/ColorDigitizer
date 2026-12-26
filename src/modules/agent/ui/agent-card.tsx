// Agent card of the Heatmap, Plot and Polar tools (one card; it follows the active tool, agent/profiles.ts): the mode (Agent only, or Agent decision with a decision model, see
// agent/decide.ts), model choice, running and stopping the agent, its log, and the checks left for a human
// (typed questions answered below the policy confidence through the API, and rejected panels). The key, base
// URL and limits are in the Settings dialog (settings-dialog.ts).
// The run lives in a reducer (agent-state.ts) fed by the runner's events; the status line is computed at
// render time. The OpenRouter SDK is loaded on first use (agent/openrouter-client.ts).
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { cellSamplePolygon } from '@/core/imaging/grid.ts';
import { useSectionVisible, useWorkspace } from '@/core/react/use-workspace.ts';
import { store } from '@/core/workspace/store.ts';
import type {
  AgentSettings,
  ColorDigitizerApi,
  Panel,
  PlotKind,
  Question,
  SettingsUi,
  ToolKind,
  Workspace,
} from '@/shared/types/index.ts';
import {
  BoundInput,
  BoundSelect,
  Btn,
  CardHead,
  Check,
  Chip,
  ChipList,
  Field,
  Fields,
  Hint,
  MainStep,
  useSettings,
} from '@/shared/ui/index.ts';
import { DEFAULT_DECISION_MODEL } from '../decide.ts';
import { DEFAULT_LLM, parsePages } from '../llm.ts';
import { loadOpenRouterSdk, makeDecisionClient, makeOpenRouterClient } from '../openrouter-client.ts';
import { createAgentRunner } from '../runner.ts';
import { agentDeps, setAgentDeps } from './agent-deps.ts';
import { type ReviewHandlers, ReviewList } from './agent-review.tsx';
import { errorText, initialRunState, type RunState, runBadge, runReducer, statusLine } from './agent-state.ts';
import { loadModelLists, type ModelInfo, useModelLists } from './model-lists.ts';

type AgentTool = 'heatmap' | 'plot' | 'polar';
/** The agent of a tool, or null: ROI and Map have none. */
const agentOf = (kind: ToolKind): AgentTool | null =>
  kind === 'heatmap' || kind === 'plot' || kind === 'polar' ? kind : null;

// What the decision model does per tool, for the mode button's tooltip.
const DECISION_TITLES: Record<AgentTool, string> = {
  heatmap:
    'Agent decision: the LLM describes each heatmap and reads its labels; a decision model locates the cells and colorbar and checks the result, and the app counts rows and columns. Fewer LLM steps and images.',
  plot: 'Agent decision: the LLM lists the charts and reads ticks, legends and labels; a decision model locates each chart, legend swatch and bar end, and the app finds the axes and snaps the points.',
  polar:
    'Agent decision: the LLM lists the charts and reads legends and labels; a decision model locates each pie, and the app fits the circle and detects the slices.',
};
const RUN_TITLES: Record<AgentTool, string> = {
  heatmap: 'An LLM finds and calibrates the heatmaps',
  plot: 'An LLM finds the plots of the chosen types and places their axes and points',
  polar: 'An LLM finds the pie, donut and polar scatter charts and extracts them',
};
// The mode names are also the buttons' icons.
const modes = (tool: AgentTool): [AgentSettings['mode'], string, string][] => [
  ['agent', 'Agent only', 'Agent only: the LLM finds, places and checks everything itself'],
  ['decision', 'Agent decision', DECISION_TITLES[tool]],
];
const PLOT_KINDS: [PlotKind, string][] = [
  ['bar', 'Bar or box'],
  ['scatter', 'Scatter'],
  ['line', 'Line'],
];

type PagesMode = 'current' | 'all' | 'range';

const options = (models: ModelInfo[]) => models.map((m) => <option key={m.id} value={m.id} label={m.name || m.id} />);

// The status line owns the 100 ms clock while a run goes, so the log and review list do not re-render with it.
// Before the first run it says what keeps Run disabled.
function RunStatus({ run, loaded, hasKey }: { run: RunState; loaded: boolean; hasKey: boolean }) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const visible = useSectionVisible('sec-agent');
  const ticking = run.running && visible;
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(tick, 100);
    return () => clearInterval(id);
  }, [ticking]);
  const idle = !loaded ? 'Open a file first.' : !hasKey ? 'No API key: set it in Settings → Agent.' : '';
  return (
    <Hint id="agent-status" aria-live="polite">
      {run.startedAt ? statusLine(run, Date.now()) : idle}
    </Hint>
  );
}

export function AgentCard() {
  const { ws, w } = useWorkspace({ section: 'sec-agent', light: false });
  const { settings } = useSettings();
  const agent = settings.agent;
  const { app } = w;
  const [run, dispatch] = useReducer(runReducer, initialRunState);
  const abort = useRef<AbortController | null>(null);
  const [pagesMode, setPagesMode] = useState<PagesMode>('current');
  const [range, setRange] = useState('');
  const { llms, deciders } = useModelLists();
  const [questions, setQuestions] = useState<Question[]>([]);
  const logEl = useRef<HTMLOListElement>(null);

  const decisionMode = agent.mode === 'decision';
  const tool = agentOf(w.tool().kind) ?? 'heatmap';
  const chart = tool !== 'heatmap';
  const hasKeyOrProxy = !!(agent.key || agent.base); // a local proxy adds the key itself
  const loaded = !!app.sourceCanvas;
  // A blank name reads "(unnamed)", as in the Panels card.
  const panelName = (id: string) => {
    const panel = app.project.panels.find((p) => p.id === id);
    return panel ? panel.name || '(unnamed)' : id;
  };

  // ------------------------------------------------------------ models

  // Shared with the Grid card's labels Model field, which uses the agent-llm-list datalist below.
  const loadModels = () => void loadModelLists(ws.settings.agent);

  // ------------------------------------------------------------ status

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a line was added
  useLayoutEffect(() => {
    if (logEl.current) logEl.current.scrollTop = logEl.current.scrollHeight;
  }, [run.log.length]);

  // ------------------------------------------------------------ run

  function selectedPages() {
    const n = app.project.source!.pageCount;
    if (pagesMode === 'current') return [ws.currentPage()];
    if (pagesMode === 'all') return Array.from({ length: n }, (_, i) => i + 1);
    return parsePages(range, n);
  }

  // focus: {panelId, note} to redo one rejected panel on its own page.
  async function start(focus: { panelId: string; note?: string } | null = null) {
    if (abort.current) return;
    const { api, runner } = agentDeps();
    const cfg = ws.settings.agent;
    const redo = focus && app.project.panels.find((p) => p.id === focus.panelId);
    if (focus && !redo) return;
    // The run belongs to the tool it starts in; a redo to the tool of its panel, whatever tool is shown.
    const runTool = redo ? agentOf(redo.tool) : tool;
    if (!runTool) return;
    let pages: number[];
    try {
      pages = redo ? [redo.page] : selectedPages();
    } catch (err) {
      ws.toast((err as Error).message, true);
      return;
    }
    api.policy.minConfidence = cfg.minConfidence;
    const controller = new AbortController();
    abort.current = controller;
    ws.setMode(null); // the agent places now, so a step waiting for a click ends
    const decision = cfg.mode === 'decision';
    const prompts =
      runTool === 'heatmap' ? { agent: cfg.prompt, decision: cfg.decisionPrompt } : cfg.chartPrompts[runTool];
    const llmModel = cfg.llm.trim() || DEFAULT_LLM;
    const decisionModel = cfg.decision.trim() || DEFAULT_DECISION_MODEL;
    dispatch({ type: 'start', now: Date.now() });
    dispatch({
      type: 'line',
      cls: 'tool',
      who: 'App',
      text: `${focus ? `Redoing ${panelName(focus.panelId)}` : 'Running'} with ${llmModel}${decision ? ` and ${decisionModel}` : ''} on page${pages.length === 1 ? '' : 's'} ${pages.join(', ')}.`,
    });
    const end = (prefix: string) => dispatch({ type: 'end', now: Date.now(), prefix });
    try {
      const sdk = await loadOpenRouterSdk();
      const out = await runner.run({
        client: makeOpenRouterClient(sdk, { key: cfg.key, base: cfg.base }),
        llmModel,
        pages,
        maxSteps: cfg.maxSteps,
        systemPrompt: decision ? prompts.decision : prompts.agent,
        tool: runTool,
        // A redo extracts its panel's plot type even when the card has that one off.
        kinds: redo ? [redo.plot.kind] : [...cfg.plotKinds],
        signal: controller.signal,
        onEvent: (event, data) => dispatch({ type: 'event', event, data }),
        focus,
        mode: decision ? 'decision' : 'agent',
        ...(decision ? { decide: makeDecisionClient({ key: cfg.key, base: cfg.base }), decisionModel } : {}),
      });
      dispatch({ type: 'usage', usage: out.usage });
      end(out.finished ? 'Done · ' : 'Stopped · ');
    } catch (err) {
      if ((err as Error).name === 'AbortError' || controller.signal.aborted) {
        dispatch({ type: 'line', cls: 'error', who: 'App', text: 'Stopped.' });
        end('Stopped · ');
      } else {
        console.error(err);
        dispatch({ type: 'line', cls: 'error', who: 'App', text: errorText(err) });
        end(`Failed: ${errorText(err)} · `);
        ws.toast(`Agent stopped: ${errorText(err)}`, true);
      }
    } finally {
      abort.current = null;
    }
  }

  // ------------------------------------------------------------ review

  // Questions come from the API (async), so they are fetched after changes settle and after a run.
  const refreshQuestions = useCallback(async () => {
    if (!w.app.sourceCanvas) return setQuestions([]);
    const { api } = agentDeps();
    // Only answered questions can be escalated. Asking builds the results of every panel, so not after each edit
    // of a project that has no answers.
    if (api.log?.().decisions.length === 0) return setQuestions([]);
    const r = await api.run('get_questions');
    setQuestions(((r.ok ? r.result : []) as Question[]).filter((q) => q.escalated));
  }, [w]);
  const version = store.getFullVersion();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` re-runs it on every full workspace change
  useEffect(() => {
    if (run.running) return;
    const id = setTimeout(() => void refreshQuestions(), 300);
    return () => clearTimeout(id);
  }, [version, run.running, refreshQuestions]);

  const rejected = app.project.panels.filter((p: Panel) => ws.reviewStatus?.(p) === 'rejected');

  const handlers: ReviewHandlers = {
    busy: run.running,
    canRun: hasKeyOrProxy,
    hasAgent: (panel) => !!agentOf(panel.tool),
    activeId: app.project.activePanelId,
    panelName,
    // The chip of an entry: select the panel on its page; a flagged-cell question zooms to that cell.
    select: async (panelId, q) => {
      const { api } = agentDeps();
      await api.run('select_panel', { panelId });
      const panel = app.project.panels.find((p) => p.id === panelId);
      if (q?.type === 'classify_flagged' && panel?.grid.corners)
        ws.zoomToPoints(cellSamplePolygon(panel.grid, q.evidence.row as number, q.evidence.col as number));
    },
    answer: async (q, value) => {
      const r = await agentDeps().api.run('answer_question', {
        questionId: q.id,
        answer: value,
        confidence: 1,
        source: 'human',
      });
      if (!r.ok) ws.toast(r.error, true);
      void refreshQuestions();
    },
    review: async (panelId, status) => {
      const r = await agentDeps().api.run('set_review', { panelId, status, source: 'human' });
      if (!r.ok) ws.toast(r.error, true);
      else
        ws.toast(
          status === 'rejected'
            ? `${panelName(panelId)} rejected. Fix it or use Redo with agent.`
            : `${panelName(panelId)} accepted.`,
        );
      void refreshQuestions();
    },
    // Deletes the panel with its calibration (undo restores it); the last panel of a page is cleared instead.
    remove: async (panelId) => {
      const name = panelName(panelId);
      const r = await agentDeps().api.run('remove_panel', { panelId });
      if (!r.ok) ws.toast(r.error, true);
      else
        ws.toast(
          `${name} ${(r.result as { cleared?: boolean }).cleared ? 'cleared' : 'deleted'}. Undo brings it back.`,
        );
      void refreshQuestions();
    },
    redo: (panelId, note) => void start({ panelId, note }),
  };

  const setAgent = (patch: Partial<AgentSettings>) => {
    Object.assign(ws.settings.agent, patch);
    agentDeps().settingsUi.save();
  };

  return (
    <>
      <CardHead
        title="Agent"
        badge={{ id: 'agent-badge', ...runBadge(run) }}
        actions={
          // biome-ignore lint/a11y/useSemanticElements: a button group inside the card head, styled by .segmented
          <div className="segmented" role="group" aria-label="Agent mode">
            {modes(tool).map(([mode, label, title]) => (
              <Btn
                key={mode}
                id={`agent-mode-${mode}`}
                data-mode={mode}
                icon={mode}
                title={title}
                pressed={(agent.mode === 'decision' ? 'decision' : 'agent') === mode}
                disabled={run.running}
                onClick={() => setAgent({ mode })}
              >
                {label}
              </Btn>
            ))}
          </div>
        }
      />
      <MainStep
        id="agent-open-settings"
        icon="settings"
        title="API key, base URL, confidence and step limits (Settings → Agent)"
        onClick={() => agentDeps().settingsUi.open('agent')}
      >
        API key and limits
      </MainStep>
      <Fields>
        <Field label="Agent model" title="OpenRouter model id; needs vision and tool calls">
          <BoundInput
            id="agent-llm"
            list="agent-llm-list"
            spellCheck={false}
            value={agent.llm || DEFAULT_LLM}
            onFocus={loadModels}
            onCommit={(v) => setAgent({ llm: v.trim() })}
          />
          <datalist id="agent-llm-list">{options(llms)}</datalist>
        </Field>
        <Field
          label="Decision model"
          id="agent-decision-field"
          hidden={!decisionMode}
          title={`OpenRouter model that reads page images and answers with decisions (boxes and choices), one ${tool === 'heatmap' ? 'heatmap' : 'chart'} at a time`}
        >
          <BoundInput
            id="agent-decision"
            list="agent-decision-list"
            spellCheck={false}
            value={agent.decision || DEFAULT_DECISION_MODEL}
            onFocus={loadModels}
            onCommit={(v) => setAgent({ decision: v.trim() })}
          />
          <datalist id="agent-decision-list">{options(deciders)}</datalist>
        </Field>
        {tool === 'plot' ? (
          <Field label="Plot types" title="The plot types the agent extracts; it skips the others and names them">
            <ChipList id="agent-plot-kinds" aria-label="Plot types">
              {PLOT_KINDS.map(([k, label]) => {
                const on = agent.plotKinds.includes(k);
                return (
                  <Chip
                    key={k}
                    data-kind={k}
                    pressed={on}
                    disabled={run.running || (on && agent.plotKinds.length === 1)}
                    title={on && agent.plotKinds.length === 1 ? 'At least one plot type' : undefined}
                    onClick={() =>
                      setAgent({
                        plotKinds: PLOT_KINDS.map(([x]) => x).filter((x) =>
                          x === k ? !on : agent.plotKinds.includes(x),
                        ),
                      })
                    }
                  >
                    {label}
                  </Chip>
                );
              })}
            </ChipList>
          </Field>
        ) : null}
        <Field label="Pages">
          <BoundSelect
            id="agent-pages"
            value={pagesMode}
            onChange={(v) => setPagesMode(v as PagesMode)}
            options={[
              { value: 'current', label: 'Current page' },
              { value: 'all', label: 'All pages' },
              { value: 'range', label: 'Page range' },
            ]}
          />
        </Field>
        <Field label="Page range" id="agent-range-field" hidden={pagesMode !== 'range'}>
          <BoundInput id="agent-range" placeholder="2-4, 7" spellCheck={false} value={range} onInput={setRange} />
        </Field>
      </Fields>
      {chart ? (
        <Check
          id="agent-snap"
          label="Snap points"
          title="Move the points the agent gives onto tick marks, bar ends, markers and the pie's circle"
          checked={agent.snap}
          disabled={run.running}
          onChange={(v) => setAgent({ snap: v })}
        />
      ) : null}
      <MainStep
        id="agent-run"
        variant="primary"
        icon="play"
        hidden={run.running}
        disabled={!loaded || !hasKeyOrProxy}
        title={`${RUN_TITLES[tool]} with your own OpenRouter key. Page images and extracted values are sent to OpenRouter and the model providers you pick.`}
        onClick={() => void start()}
      >
        Run agent
      </MainStep>
      <MainStep
        id="agent-stop"
        variant="danger"
        icon="stop"
        hidden={!run.running}
        onClick={() => abort.current?.abort()}
      >
        Stop agent
      </MainStep>
      <ReviewList questions={questions} rejected={rejected} h={handlers} />
      <ol id="agent-log" className="agent-log" hidden={!run.log.length} ref={logEl}>
        {run.log.map((l) => (
          <li key={l.id} className={l.cls}>
            <span className={`who ${l.who.toLowerCase()}`}>{l.who}</span>
            {l.text}
          </li>
        ))}
      </ol>
      <RunStatus run={run} loaded={loaded} hasKey={hasKeyOrProxy} />
    </>
  );
}

/** Give the card what it needs besides the workspace; called once at startup, after the cards are mounted. */
export function setupAgentPanel(ws: Workspace, api: ColorDigitizerApi, settingsUi: SettingsUi) {
  const runner = createAgentRunner(ws, api);
  setAgentDeps({ api, runner, settingsUi });
  return { runner };
}
