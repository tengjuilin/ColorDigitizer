// The Plot tool's Axes card: the plot type, then its axes. A bar or box plot has one value axis, a scatter or
// line plot an x and a y axis; each is two points placed on labelled ticks (Place … points), a scale and
// the two points' values on one row (low end first; a placed point starts at 0 or 1, so there is nothing to
// remove: placing again starts the axis over). The Hint says which way a bar plot's bars stand and how many
// axes groups (categories) its points form (they are named in the Datasets card).
// Value fields are keyed by point id so an input keeps its draft and focus; handlers look the point up in the
// live project by id. Read in render, write in handlers (docs/react.md, "The card pattern").
import { useLayoutEffect, useRef } from 'react';
import { useWorkspace } from '@/core/react/use-workspace.ts';
import type { AxisTick, ChartAxisScale, PlotAxis, PlotKind, WorkspaceContext } from '@/shared/types/index.ts';
import {
  BoundInput,
  BoundSelect,
  Btn,
  CardHead,
  Field,
  Fields,
  Hint,
  InputPair,
  MainStep,
  Notice,
  parseNumber,
  SplitActions,
} from '@/shared/ui/index.ts';
import { joinSummary } from '@/shared/utils/results-summary.ts';
import { setAxisScale, setPlotKind } from '../plot-edit.ts';
import {
  AXIS_DEFAULTS,
  AXIS_NAMES,
  axesOf,
  axisDir,
  axisPointsLowFirst,
  axisProblem,
  categoriesOf,
  markTyped,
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

// One axis point's value. Undo takes the whole edit as one step (history is pushed on the first keystroke).
function PointValue({
  w,
  axis,
  tick: k,
  end,
}: {
  w: WorkspaceContext;
  axis: PlotAxisKey;
  tick: AxisTick;
  end: string;
}) {
  const pushed = useRef(false);
  const live = () => w.activePanel().plot[axis].points.find((x) => x.id === k.id);
  return (
    <BoundInput
      kind="number"
      step="any"
      aria-invalid={!Number.isFinite(k.value) || undefined}
      data-id={k.id}
      aria-label={`Value of the ${AXIS_NAMES[axis]} axis point at the ${end}`}
      title={`Value of the ${AXIS_NAMES[axis]} axis point at the ${end}`}
      value={Number.isFinite(k.value) ? k.value : ''}
      onFocus={() => {
        pushed.current = false;
      }}
      // Not in onInput, which React skips when the text stays the same: a 0 typed over the default 0.
      onInputCapture={() => {
        const tick = live();
        if (tick) markTyped(tick);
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
  );
}

// Where an axis' two points lie, low end first, for the value fields' labels.
function endNames(axis: PlotAxis): [string, string] {
  const dir = axisDir(axis);
  return dir === 'x' ? ['left', 'right'] : dir === 'y' ? ['bottom', 'top'] : ['first point', 'second point'];
}

function AxisBlock({ w, axis: key }: { w: WorkspaceContext; axis: PlotAxisKey }) {
  const axis = w.activePanel().plot[key];
  const label = key === 'value' ? 'Value' : key.toUpperCase();
  // Both values on one row, low end first. A point not placed yet shows its default, greyed out.
  const points = axisPointsLowFirst(axis);
  const ends = endNames(axis);
  return (
    <div className="axis-block">
      <Fields>
        <Field label={key === 'value' ? 'Scale' : `${label} scale`}>
          <BoundSelect
            id={`plot-${key}-scale`}
            value={axis.scale}
            options={SCALES}
            onChange={(v) => w.commit((p) => setAxisScale(p.plot, key, v as ChartAxisScale))}
          />
        </Field>
        <Field
          as="div"
          label={key === 'value' ? 'Values' : `${label} values`}
          title={`Values of the two ${AXIS_NAMES[key]} axis points, low end first; placed points start at 0 and 1`}
        >
          <InputPair id={`plot-${key}-values`}>
            {AXIS_DEFAULTS.map((d, i) =>
              points[i] ? (
                <PointValue key={points[i].id} w={w} axis={key} tick={points[i]} end={ends[i]} />
              ) : (
                <input
                  key={`empty-${d}`}
                  type="number"
                  disabled
                  placeholder={String(d)}
                  aria-label={`Value of the ${ends[i]} of the ${AXIS_NAMES[key]} axis (place it first)`}
                />
              ),
            )}
          </InputPair>
        </Field>
      </Fields>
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
              w.commit((p) => setPlotKind(p.plot, v as PlotKind));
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
