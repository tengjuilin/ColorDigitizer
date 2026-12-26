// Agent pane of the Settings dialog: the OpenRouter key and base URL, the limits, and the prompts. The key
// is only stored when Remember is ticked (settings-dialog.ts save), otherwise it lasts for this visit.

import { useState } from 'react';
import { AGENT_TOOLS } from '@/core/workspace/sections.ts';
import { LABELS_PROMPT } from '@/modules/agent/labels.ts';
import { AGENT_PROFILES, type AgentTool } from '@/modules/agent/profiles.ts';
import type { AgentSettings } from '@/shared/types/index.ts';
import {
  Actions,
  BoundInput,
  BoundSelect,
  Btn,
  Check,
  Field,
  Fields,
  parseNumber,
  SecretInput,
  useSettings,
} from '@/shared/ui/index.ts';
import { useSettingsCtl } from './settings-ctl.ts';

interface PromptSpec {
  id: string;
  label: string;
  title: string;
  rows: number;
  fallback: () => string;
  get: (a: AgentSettings) => string;
  set: (a: AgentSettings, v: string) => void;
}

const TOOLS: { value: AgentTool; label: string }[] = [
  { value: 'heatmap', label: 'Heatmap' },
  { value: 'plot', label: 'Plot' },
  { value: 'polar', label: 'Polar' },
];

// Prompts show the built-in text when not customized; saving it unchanged (or empty) stores '' so later
// versions of the built-in prompt still apply. Each tool's agent has its own pair (Heatmap's are `prompt` and
// `decisionPrompt`, the charts' are in `chartPrompts`).
function agentPrompts(tool: AgentTool, a: AgentSettings): PromptSpec[] {
  const profile = AGENT_PROFILES[tool];
  const pair = (which: 'agent' | 'decision') => ({
    get: (s: AgentSettings) =>
      tool === 'heatmap' ? (which === 'agent' ? s.prompt : s.decisionPrompt) : s.chartPrompts[tool][which],
    set: (s: AgentSettings, v: string) => {
      if (tool !== 'heatmap') s.chartPrompts[tool][which] = v;
      else if (which === 'agent') s.prompt = v;
      else s.decisionPrompt = v;
    },
  });
  return [
    {
      id: 'agent-prompt',
      label: 'Agent prompt',
      title: 'System prompt of the extraction agent (Run agent)',
      rows: 10,
      fallback: () => profile.systemPrompt(a.plotKinds),
      ...pair('agent'),
    },
    {
      id: 'agent-decision-prompt',
      label: 'Agent decision prompt',
      title: 'System prompt of the LLM in Agent decision mode',
      rows: 10,
      fallback: () => profile.decision?.prompt(a.plotKinds) ?? '',
      ...pair('decision'),
    },
  ];
}
const LABELS: PromptSpec = {
  id: 'agent-labels-prompt',
  label: 'Label reader prompt',
  title: 'System prompt of Read labels with AI (Grid card)',
  rows: 6,
  fallback: () => LABELS_PROMPT || '',
  get: (s) => s.labelsPrompt,
  set: (s, v) => {
    s.labelsPrompt = v;
  },
};

export function AgentPane() {
  const ctl = useSettingsCtl();
  const { settings } = useSettings();
  const a = settings.agent;
  // The active tool's prompts first, when it has an agent.
  const active = ctl.ws.tool?.()?.kind ?? 'heatmap';
  const [tool, setTool] = useState<AgentTool>(
    (AGENT_TOOLS as readonly string[]).includes(active) ? (active as AgentTool) : 'heatmap',
  );

  // Numbers apply on change; an empty or invalid entry goes back to the stored value.
  const number =
    (key: 'minConfidence' | 'maxSteps', lo: number, hi: number, round = false) =>
    (text: string) => {
      const v = parseNumber(text);
      if (v === null) return;
      const clamped = Math.min(hi, Math.max(lo, v));
      ctl.settings.agent[key] = round ? Math.round(clamped) : clamped;
      ctl.changed();
    };

  return (
    <>
      <Fields>
        <Field
          as="div"
          htmlFor="agent-key"
          title="Needed to run the agent and Read labels with AI"
          label={
            <>
              OpenRouter API key ·{' '}
              <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">
                get one
              </a>
            </>
          }
        >
          <SecretInput
            id="agent-key"
            spellCheck={false}
            placeholder="sk-or-…"
            read={() => ctl.settings.agent.key}
            onInput={(v) => {
              ctl.settings.agent.key = v;
              ctl.notifyOnly();
            }}
            onCommit={() => ctl.changed()}
          />
        </Field>
        <Check
          id="agent-remember"
          label="Remember the key in this browser"
          title="Without it, the key is forgotten when you close the page"
          checked={a.rememberKey}
          onChange={(v) => {
            ctl.settings.agent.rememberKey = v;
            ctl.changed();
          }}
        />
        <Field
          label="Minimum confidence"
          title="Answers to typed questions below this confidence (given through the API) are left for you under Needs review"
        >
          <BoundInput
            id="agent-minconf"
            kind="number"
            min={0}
            max={1}
            step={0.01}
            className="num"
            value={a.minConfidence}
            onCommit={number('minConfidence', 0, 1)}
          />
        </Field>
        <Field label="Maximum steps" title="The run stops after this many LLM calls">
          <BoundInput
            id="agent-steps"
            kind="number"
            min={5}
            max={400}
            className="num"
            value={a.maxSteps}
            onCommit={number('maxSteps', 5, 400, true)}
          />
        </Field>
        <Field
          label="API base URL"
          title="For OpenRouter-compatible proxies, such as npm run proxy at http://localhost:8787/api/v1, which adds the key itself. Leave it empty otherwise."
        >
          <BoundInput
            id="agent-base"
            kind="url"
            spellCheck={false}
            placeholder="https://openrouter.ai/api/v1"
            value={a.base}
            onInput={(v) => {
              ctl.settings.agent.base = v.trim();
              ctl.notifyOnly();
            }}
            onCommit={() => ctl.changed()}
          />
        </Field>
      </Fields>
      <h3 title="The instructions sent to the models. Edits are saved with the settings.">Prompts</h3>
      <Fields>
        <Field label="Agent" title="Each tool's agent has its own prompts">
          <BoundSelect id="agent-prompt-tool" value={tool} options={TOOLS} onChange={(v) => setTool(v as AgentTool)} />
        </Field>
      </Fields>
      {agentPrompts(tool, a).map((p) => (
        <PromptField key={`${tool}-${p.id}`} p={p} value={p.get(a)} />
      ))}
      {tool === 'heatmap' && <PromptField p={LABELS} value={a.labelsPrompt} />}
    </>
  );
}

function PromptField({ p, value }: { p: PromptSpec; value: string }) {
  const ctl = useSettingsCtl();
  const set = (v: string) => {
    p.set(ctl.settings.agent, v);
    ctl.changed();
  };
  return (
    <>
      <Field stack label={p.label} title={p.title}>
        <BoundInput
          id={p.id}
          kind="textarea"
          rows={p.rows}
          spellCheck={false}
          value={value || p.fallback()}
          onCommit={(text) => {
            const v = text.trim();
            set(v === p.fallback().trim() ? '' : v);
          }}
        />
      </Field>
      <Actions>
        <Btn id={`${p.id}-reset`} icon="reset" title="Go back to the built-in text" onClick={() => set('')}>
          {`Reset ${p.label.toLowerCase()}`}
        </Btn>
      </Actions>
    </>
  );
}
