// The Plot tool's Axes card: the plot type, then its axes. A bar or box plot has one value axis, a scatter or
// line plot an x and a y axis; each is two points placed on labelled ticks (Place … points), their typed
// values and a scale. The Hint says which way a bar plot's bars stand and how many axes groups (categories) its
// points form (they are named in the Datasets card).
// Rows are keyed by point id so an input keeps its draft and focus; handlers look the point up in the live
// project by id. Read in render, write in handlers (docs/react.md, "The card pattern").
import { useLayoutEffect, useRef } from 'react';
import type { AxisTick, ChartAxisScale, PlotKind, WorkspaceContext } from '../../../types/index.ts';
import {
  BoundInput,
  BoundSelect,
  Btn,
  CardHead,
  Field,
  Fields,
  Hint,
  MainStep,
  Notice,
  parseNumber,
  SplitActions,
} from '../../../ui/index.ts';
import { useWorkspace } from '../../react/use-workspace.ts';
import { joinSummary } from '../../results-summary.ts';
import {
  AXIS_NAMES,
  axesOf,
  axisProblem,
  categoriesOf,
  orientationOf,
  type PlotAxisKey,
  plotProblem,
} from '../plot-model.ts';
import type { PlotMode } from '../plot-tool.ts';
import { usePlotTool } from './plot-context.ts';
import { flushPlotFocus } from './plot-focus.ts';

const KINDS: { value: PlotKind; label: string; title: string }[] = [
  { value: 'bar', label: 'Bar or box', title: 'One value axis; axes groups from where the points are' },
  { value: 'scatter', label: 'Scatter', title: 'x and y axes; points in the order placed' },
  { value: 'line', label: 'Line', title: 'x and y axes; points in order along x' },
];
const SCALES = [
  { value: 'linear', label: 'Linear' },
  { value: 'log10', label: 'Log10' },
];
const MODE: Record<PlotAxisKey, PlotMode> = { value: 'vtick', x: 'xtick', y: 'ytick' };
const HOTKEY: Record<PlotAxisKey, string> = { value: 'plotValueAxis', x: 'plotXtick', y: 'plotYtick' };

function PointRow({ w, axis, tick: k }: { w: WorkspaceContext; axis: PlotAxisKey; tick: AxisTick }) {
  const pushed = useRef(false);
  const live = () => w.activePanel().plot[axis].points.find((x) => x.id === k.id);
  const name = AXIS_NAMES[axis];
  return (
    <tr data-id={k.id} className={Number.isFinite(k.value) ? undefined : 'invalid'}>
      <td>
        <BoundInput
          kind="number"
          step="any"
          placeholder="0"
          aria-label={`Value of the ${name} axis point`}
          value={Number.isFinite(k.value) ? k.value : ''}
          onFocus={() => {
            pushed.current = false;
          }}
          onInput={(text) => {
            const tick = live();
            if (!tick) return;
            if (!pushed.current) w.pushHistory();
            pushed.current = true;
            tick.value = parseNumber(text) ?? Number.NaN;
            w.changed({ light: true });
          }}
          onCommit={() => w.changed()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
      </td>
      <td>
        <Btn
          variant="subtle"
          icon="close"
          className="icon-only"
          title="Remove the point"
          aria-label={`Remove the ${name} axis point`}
          onClick={() =>
            w.commit((p) => {
              const a = p.plot[axis];
              a.points = a.points.filter((x) => x.id !== k.id);
            })
          }
        />
      </td>
    </tr>
  );
}

function AxisBlock({ w, axis: key }: { w: WorkspaceContext; axis: PlotAxisKey }) {
  const axis = w.activePanel().plot[key];
  const label = key === 'value' ? 'Value' : key.toUpperCase();
  return (
    <div className="axis-block">
      <Fields>
        <Field label={key === 'value' ? 'Scale' : `${label} scale`}>
          <BoundSelect
            id={`plot-${key}-scale`}
            value={axis.scale}
            options={SCALES}
            onChange={(v) => w.commit((p) => (p.plot[key].scale = v as ChartAxisScale))}
          />
        </Field>
      </Fields>
      <table className="ticks" hidden={!axis.points.length}>
        <thead>
          <tr>
            <th>{label} value</th>
            <th />
          </tr>
        </thead>
        <tbody id={`plot-${key}-points`}>
          {axis.points.map((k) => (
            <PointRow key={k.id} w={w} axis={key} tick={k} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PlotAxesCard() {
  const { w } = useWorkspace({ section: 'sec-plot-axes' });
  const pctx = usePlotTool();
  const panel = w.activePanel();
  const plot = panel.plot;
  useLayoutEffect(flushPlotFocus);
  const mode = w.app.mode?.type;
  const keys = axesOf(plot);
  const done = keys.filter((k) => !axisProblem(plot, k));
  // A required card: green when every axis of the plot type is calibrated, else todo (docs/ui.md, section 5).
  const badge = {
    id: 'plot-axes-state',
    text: done.length === keys.length ? 'calibrated' : done.length ? `${done.join(', ')} calibrated` : 'not calibrated',
    ok: done.length === keys.length,
  };
  // Axis problems only: "Add points." belongs to the Datasets card.
  const problem = plotProblem(panel);
  const notice = problem && problem !== 'Add points.' ? problem : '';
  const orientation = orientationOf(plot);
  const nCats = plot.kind === 'bar' ? categoriesOf(plot).categories.length : 0;
  const place = (key: PlotAxisKey) => (
    <Btn
      key={key}
      id={`plot-${key}-place`}
      variant="primary"
      icon="place"
      hotkey={HOTKEY[key]}
      title={`Click two labelled ticks on the ${AXIS_NAMES[key]} axis and type their values. Shortcut: {key}`}
      pressed={mode === MODE[key]}
      onClick={() => pctx.toggleMode(MODE[key])}
    >
      Place {key} points
    </Btn>
  );
  return (
    <>
      <CardHead title="Axes" badge={badge} />
      <Notice id="plot-axes-problem">{notice}</Notice>
      <Fields>
        <Field label="Plot type">
          <BoundSelect
            id="plot-kind"
            value={plot.kind}
            options={KINDS}
            onChange={(v) => {
              if (mode === 'vtick' || mode === 'xtick' || mode === 'ytick') w.setMode(null);
              w.commit((p) => {
                p.plot.kind = v as PlotKind;
              });
            }}
          />
        </Field>
      </Fields>
      {plot.kind === 'bar' ? (
        <MainStep
          id="plot-value-place"
          variant="primary"
          icon="place"
          hotkey="plotValueAxis"
          title="Click two labelled ticks on the value axis and type their values. Shortcut: {key}"
          pressed={mode === 'vtick'}
          onClick={() => pctx.toggleMode('vtick')}
        >
          Place value axis points
        </MainStep>
      ) : (
        <SplitActions>{(['x', 'y'] as const).map(place)}</SplitActions>
      )}
      <Hint id="plot-axes-hint">
        {plot.kind === 'bar' && orientation
          ? joinSummary([`${orientation} bars`, nCats > 0 && `${nCats} ${nCats === 1 ? 'axes group' : 'axes groups'}`])
          : ''}
      </Hint>
      {keys.map((key) => (
        <AxisBlock key={key} w={w} axis={key} />
      ))}
    </>
  );
}
