// The Axes card of the Map tool: Add x / y ticks, and per axis its side, scale, a tick table (value,
// position in % across the plot area, remove), Fill values and a misfit notice; breaks in Options. The axes
// live where the active tool's editor says (axis-edit.ts: panel.map). Rows are keyed by tick id so
// a row keeps its input and focus while ticks come and go; handlers look the tick up in the live project by id.
// Read in render, write in handlers (docs/react.md, "The card pattern").
import { useLayoutEffect, useRef } from 'react';
import { axisMisfit, fillTickValues, misfitTicks } from '@/core/imaging/axis.ts';
import { newChartId } from '@/core/project/chart-project.ts';
import { useWorkspace } from '@/core/react/use-workspace.ts';
import type { AxisSide, AxisTick, ChartAxis, Panel, WorkspaceContext } from '@/shared/types/index.ts';
import {
  BoundInput,
  BoundSelect,
  Btn,
  CardHead,
  Field,
  Fields,
  Notice,
  Options,
  SplitActions,
} from '@/shared/ui/index.ts';
import { formatNumber } from '@/shared/utils/tables.ts';
import { type AxisEditor, axisEditorFor } from './axis-edit.ts';
import { flushAxisTickFocus } from './axis-tick-focus.ts';
import { type AxisKey, chartAxisCal, chartAxisFns, plotPos } from './chart-axis.ts';

const SIDES: Record<AxisKey, { value: AxisSide; label: string }[]> = {
  x: [
    { value: 'bottom', label: 'Bottom' },
    { value: 'top', label: 'Top' },
  ],
  y: [
    { value: 'left', label: 'Left' },
    { value: 'right', label: 'Right' },
  ],
};
const SCALE_LABELS: Record<ChartAxis['scale'], string> = { linear: 'Linear', log10: 'Log10' };

// A tick further off the least-squares line through the others than this share of the axis range is named.
const MISFIT = 0.03;

const pctOf = (t: number) => Math.round(t * 1000) / 10;

function TickRow({
  w,
  ed,
  axis,
  tick: k,
  panel,
}: {
  w: WorkspaceContext;
  ed: AxisEditor;
  axis: AxisKey;
  tick: AxisTick;
  panel: Panel;
}) {
  const pushed = useRef(false);
  const live = () => ed.axisOf(w.activePanel(), axis).ticks.find((x) => x.id === k.id);
  const pushOnce = () => {
    if (!pushed.current) w.pushHistory();
    pushed.current = true;
  };
  const reset = () => {
    pushed.current = false;
  };
  const t = panel.grid.corners ? plotPos(panel.grid.corners, axis, k) : Number.NaN;
  const ends = axis === 'x' ? ['left', 'right'] : ['top', 'bottom'];
  return (
    <tr data-id={k.id} className={Number.isFinite(k.value) ? undefined : 'invalid'}>
      <td>
        <BoundInput
          kind="number"
          step="any"
          placeholder="value"
          aria-label={`${axis.toUpperCase()} axis tick value`}
          value={Number.isFinite(k.value) ? k.value : ''}
          onFocus={reset}
          onInput={(text) => {
            const tick = live();
            if (!tick) return;
            pushOnce();
            tick.value = text === '' ? Number.NaN : Number(text);
            w.changed({ light: true });
          }}
          onCommit={() => w.changed()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            // Escape after typing a value ends tick mode too; otherwise the next click on the image (meant
            // to leave the mode) adds another tick.
            if (e.key === 'Escape') {
              e.stopPropagation();
              e.currentTarget.blur();
              w.setMode(null);
            }
          }}
        />
      </td>
      <td className="pos">
        <BoundInput
          kind="number"
          step="any"
          min={-50}
          max={150}
          className="num"
          aria-label={`Position in % across the plot area (${axis} axis)`}
          title={`Position across the plot area: 0% at the ${ends[0]}, 100% at the ${ends[1]}`}
          value={Number.isFinite(t) ? pctOf(t) : ''}
          onFocus={reset}
          onCommit={(text) => {
            const p = w.activePanel();
            const tick = live();
            const v = Number(text);
            if (!tick || !p.grid.corners || text === '' || !Number.isFinite(v)) return w.changed();
            pushOnce();
            Object.assign(tick, ed.edgePoint(p, axis, v / 100));
            w.changed();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
        %
      </td>
      <td>
        <Btn
          variant="subtle"
          icon="close"
          className="icon-only"
          title="Remove tick"
          aria-label="Remove tick"
          onClick={() =>
            w.commit((p) => {
              const a = ed.axisOf(p, axis);
              a.ticks = a.ticks.filter((x) => x.id !== k.id);
            })
          }
        />
      </td>
    </tr>
  );
}

// Values for the ticks without one, from the typed ones, when the ticks are evenly spaced.
function fillValues(w: WorkspaceContext, ed: AxisEditor, key: AxisKey) {
  const panel = w.activePanel();
  const axis = ed.axisOf(panel, key);
  const corners = panel.grid.corners;
  if (!corners) return;
  const pos = axis.ticks.map((k) => plotPos(corners, key, k));
  const known = axis.ticks.flatMap((k, i) => (Number.isFinite(k.value) ? [{ i, value: k.value }] : []));
  const values = fillTickValues(pos, known, axis.scale);
  if (!values) {
    w.toast('Type two values on evenly spaced ticks first; the ticks must be evenly spaced.', true);
    return;
  }
  w.commit((p) => ed.axisOf(p, key).ticks.forEach((k, i) => (k.value = values[i])));
}

// Why `key`'s axis gives no values, or the tick that does not fit the others.
function axisNotice(panel: Panel, ed: AxisEditor, key: AxisKey) {
  const axis = ed.axisOf(panel, key);
  const corners = panel.grid.corners;
  if (!corners) return '';
  const fns = chartAxisFns(corners, axis, key);
  if (fns.problem) return fns.problem;
  const misfit = axisMisfit(chartAxisCal(corners, axis));
  if (!misfit || misfit.miss <= MISFIT) return '';
  return `Check the values: the ${key} ${misfitTicks(misfit, (i) => `at ${formatNumber(axis.ticks[i].value)}`)} ${Math.round(misfit.miss * 100)}% of the range off the line through the others.`;
}

function AxisBlock({ w, ed, panel, axis: key }: { w: WorkspaceContext; ed: AxisEditor; panel: Panel; axis: AxisKey }) {
  const axis = ed.axisOf(panel, key);
  const X = key.toUpperCase();
  const typed = axis.ticks.filter((k) => Number.isFinite(k.value)).length;
  const canFill = typed >= 2 && typed < axis.ticks.length;
  return (
    <div className="axis-block">
      <Fields>
        <Field label={`${X} side`}>
          <BoundSelect
            id={`axis-${key}-side`}
            value={axis.side}
            options={SIDES[key]}
            onChange={(v) => w.commit((p) => (ed.axisOf(p, key).side = v as AxisSide))}
          />
        </Field>
        <Field label={`${X} scale`}>
          <BoundSelect
            id={`axis-${key}-scale`}
            value={axis.scale}
            options={ed.scales.map((s) => ({ value: s, label: SCALE_LABELS[s] }))}
            onChange={(v) => w.commit((p) => (ed.axisOf(p, key).scale = v as ChartAxis['scale']))}
          />
        </Field>
      </Fields>
      <table className="ticks" hidden={axis.ticks.length === 0}>
        <thead>
          <tr>
            <th>{X} value</th>
            <th>Position</th>
            <th />
          </tr>
        </thead>
        <tbody id={`axis-${key}-ticks`}>
          {axis.ticks.map((k) => (
            <TickRow key={k.id} w={w} ed={ed} axis={key} tick={k} panel={panel} />
          ))}
        </tbody>
      </table>
      {canFill ? (
        <Btn
          variant="subtle"
          icon="type"
          id={`axis-${key}-fill`}
          title="Fill the other ticks' values from the typed ones, in even steps (geometric on a log axis)"
          onClick={() => fillValues(w, ed, key)}
        >
          Fill values
        </Btn>
      ) : null}
      <Notice id={`axis-${key}-problem`}>{axisNotice(panel, ed, key)}</Notice>
    </div>
  );
}

function BreakRow({
  w,
  ed,
  axis: key,
  id,
  t0,
  t1,
}: {
  w: WorkspaceContext;
  ed: AxisEditor;
  axis: AxisKey;
  id: string;
  t0: number;
  t1: number;
}) {
  const set = (end: 't0' | 't1', text: string) => {
    const v = Number(text) / 100;
    if (text === '' || !Number.isFinite(v)) return w.changed();
    w.commit((p) => {
      const b = ed.axisOf(p, key).breaks.find((x) => x.id === id);
      if (!b) return;
      b[end] = v;
      if (b.t0 > b.t1) [b.t0, b.t1] = [b.t1, b.t0];
    });
  };
  return (
    <tr data-id={id}>
      <td>{key}</td>
      {(['t0', 't1'] as const).map((end) => (
        <td className="pos" key={end}>
          <BoundInput
            kind="number"
            step="any"
            className="num"
            aria-label={`${end === 't0' ? 'Start' : 'End'} of the ${key} axis break in % across the plot area`}
            value={pctOf(end === 't0' ? t0 : t1)}
            onCommit={(text) => set(end, text)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          %
        </td>
      ))}
      <td>
        <Btn
          variant="subtle"
          icon="close"
          className="icon-only"
          title="Remove the break"
          aria-label="Remove the break"
          onClick={() =>
            w.commit((p) => {
              const a = ed.axisOf(p, key);
              a.breaks = a.breaks.filter((x) => x.id !== id);
            })
          }
        />
      </td>
    </tr>
  );
}

function Breaks({ w, ed, panel }: { w: WorkspaceContext; ed: AxisEditor; panel: Panel }) {
  const rows = (['x', 'y'] as const).flatMap((key) => ed.axisOf(panel, key).breaks.map((b) => ({ key, ...b })));
  const add = (key: AxisKey) =>
    w.commit((p) => ed.axisOf(p, key).breaks.push({ id: newChartId('b'), t0: 0.45, t1: 0.55 }));
  return (
    <Options summary="Axis breaks" note={rows.length ? String(rows.length) : 'none'} id="axis-breaks">
      <table className="ticks" hidden={!rows.length}>
        <thead>
          <tr>
            <th>Axis</th>
            <th>From</th>
            <th>To</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <BreakRow key={b.id} w={w} ed={ed} axis={b.key} id={b.id} t0={b.t0} t1={b.t1} />
          ))}
        </tbody>
      </table>
      <SplitActions>
        {(['x', 'y'] as const).map((key) => (
          <Btn
            key={key}
            icon="plus"
            id={`axis-${key}-break`}
            title={`Add a gap in the ${key} axis, in % across the plot area; each side of it needs two ticks`}
            onClick={() => add(key)}
          >
            Add {key} break
          </Btn>
        ))}
      </SplitActions>
    </Options>
  );
}

export function AxesCard() {
  const { w } = useWorkspace({ section: 'sec-axes' });
  const panel = w.activePanel();
  const ed = axisEditorFor(w.tool().kind);
  useLayoutEffect(flushAxisTickFocus);
  if (!ed) return null;
  const mode = w.app.mode?.type;
  const calibrated = (['x', 'y'] as const).filter(
    (key) => chartAxisFns(panel.grid.corners, ed.axisOf(panel, key), key).value,
  );
  // An optional card: green when both axes are calibrated, plain otherwise (docs/ui.md, section 5).
  const badge = {
    text: calibrated.length ? `${calibrated.join(', ')} calibrated` : 'pixels',
    ok: calibrated.length === 2 || undefined,
  };
  return (
    <>
      <CardHead title="Axes" tag="optional" badge={{ id: 'axes-state', ...badge }} />
      <SplitActions>
        {(['x', 'y'] as const).map((key) => (
          <Btn
            key={key}
            id={`axis-${key}-add`}
            icon="plus"
            hotkey={ed.hotkeys[key]}
            title={`Click labelled ticks on the ${key} axis and type their values. Shortcut: {key}`}
            pressed={mode === `${key}tick`}
            disabled={!panel.grid.corners}
            onClick={() => ed.toggleMode(`${key}tick`)}
          >
            Add {key} ticks
          </Btn>
        ))}
      </SplitActions>
      {(['x', 'y'] as const).map((key) => (
        <AxisBlock key={key} w={w} ed={ed} panel={panel} axis={key} />
      ))}
      <Breaks w={w} ed={ed} panel={panel} />
    </>
  );
}
