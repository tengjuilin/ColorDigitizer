// The Polar tool's Chart card: the chart type (Pie, Polar scatter), Place center, and for a polar scatter plot the
// radius ticks (distance from the center → value; Linear or Log10) and the angle ticks (direction → angle), each two
// values on one row. A tick placed a third time starts its pair over. The angle unit is in Options (pies give their
// sweeps in it). Without two typed angle ticks the Hint says where 0 is and which way angles grow.
// Value fields are keyed by tick id so an input keeps its draft and focus; handlers look the tick up in the live
// project by id. Read in render, write in handlers (docs/react.md, "The card pattern").
import { useLayoutEffect, useRef } from 'react';
import { useWorkspace } from '@/core/react/use-workspace.ts';
import type { AxisTick, PolarKind, PolarSettings, WorkspaceContext } from '@/shared/types/index.ts';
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
  Options,
  parseNumber,
  SplitActions,
} from '@/shared/ui/index.ts';
import { joinSummary } from '@/shared/utils/results-summary.ts';
import { formatNumber } from '@/shared/utils/tables.ts';
import { polarAngleCal, polarRadialProblem, setPieRadius, setPolarKind } from '../polar-model.ts';
import { usePolarTool } from './polar-context.ts';
import { flushPolarFocus } from './polar-focus.ts';

const KINDS: { value: PolarKind; label: string; title: string }[] = [
  { value: 'pie', label: 'Pie or donut', title: 'Slices of one ring: share, sweep angle, value from a total' },
  { value: 'polar-scatter', label: 'Polar scatter', title: 'Points in series: angle and radius' },
];
const SCALES = [
  { value: 'linear', label: 'Linear' },
  { value: 'log10', label: 'Log10' },
];
const UNITS = [
  { value: 'deg', label: 'Degrees' },
  { value: 'rad', label: 'Radians' },
];
type Which = 'radius' | 'angle';
const ticksOf = (polar: PolarSettings, which: Which): AxisTick[] =>
  which === 'radius' ? polar.radial.ticks : polar.angleTicks;

// One tick's value. Undo takes the whole edit as one step (history is pushed on the first keystroke).
function TickValue({ w, which, tick: k, n }: { w: WorkspaceContext; which: Which; tick: AxisTick; n: number }) {
  const pushed = useRef(false);
  const live = () => ticksOf(w.activePanel().polar, which).find((x) => x.id === k.id);
  const label = `Value of ${which} tick ${n}`;
  return (
    <BoundInput
      kind="number"
      step="any"
      aria-invalid={!Number.isFinite(k.value) || undefined}
      data-id={k.id}
      aria-label={label}
      title={label}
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
  );
}

function TickValues({ w, which }: { w: WorkspaceContext; which: Which }) {
  const ticks = ticksOf(w.activePanel().polar, which);
  return (
    <InputPair id={`polar-${which}-values`}>
      {[0, 1].map((i) =>
        ticks[i] ? (
          <TickValue key={ticks[i].id} w={w} which={which} tick={ticks[i]} n={i + 1} />
        ) : (
          <input
            key={`empty-${i}`}
            type="number"
            disabled
            aria-label={`Value of ${which} tick ${i + 1} (place it first)`}
          />
        ),
      )}
    </InputPair>
  );
}

// A pie's radius or its hole (page px), also dragged on the image. Only a change is an undo step.
function CircleField({ w, which, value }: { w: WorkspaceContext; which: 'outer' | 'hole'; value: number }) {
  const outer = which === 'outer';
  return (
    <Field
      label={outer ? 'Radius' : 'Hole'}
      title={
        outer
          ? 'Radius of the pie in page pixels; drag the circle on the image to change it'
          : 'Radius of the donut hole in page pixels (0: a pie); drag its circle on the image to change it'
      }
    >
      <BoundInput
        id={`polar-${which}-radius`}
        kind="number"
        min={0}
        step="any"
        className="num"
        value={Math.round(value * 10) / 10}
        onCommit={(text) => {
          const v = parseNumber(text);
          const ring = w.activePanel().polar.rings[0];
          if (v === null || !ring || Math.abs(v - (outer ? ring.r1 : ring.r0)) < 0.05) return;
          w.commit((p) => setPieRadius(p.polar, which, v));
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </Field>
  );
}

// Where angle 0 is and which way angles grow, in clock words.
function angleText(polar: PolarSettings) {
  const cal = polarAngleCal(polar);
  if ('problem' in cal) return '';
  const clock = Math.round((((cal.zero + Math.PI / 2) / (2 * Math.PI)) * 12 + 12) % 12) || 12;
  return `0 at ${clock} o’clock, ${cal.clockwise ? 'clockwise' : 'counter-clockwise'}`;
}

export function PolarChartCard() {
  const { w } = useWorkspace({ section: 'sec-polar-chart' });
  const qctx = usePolarTool();
  const polar = w.activePanel().polar;
  useLayoutEffect(flushPolarFocus);
  const mode = w.app.mode?.type;
  const pie = polar.kind === 'pie';
  const angle = pie || !polar.center ? null : polarAngleCal(polar);
  const angleProblem = angle && 'problem' in angle ? angle.problem : '';
  const radialProblem = pie || !polar.center ? '' : (polarRadialProblem(polar) ?? '');
  const done = !!polar.center && (pie ? polar.radius > 0 : !radialProblem && !angleProblem);
  const ring = polar.rings[0];
  return (
    <>
      <CardHead
        title="Chart"
        badge={{ id: 'polar-chart-state', text: done ? 'calibrated' : 'not calibrated', ok: done }}
      />
      <Notice id="polar-chart-problem">{joinSummary([radialProblem, angleProblem])}</Notice>
      <Fields>
        <Field label="Chart type">
          <BoundSelect
            id="polar-kind"
            value={polar.kind}
            options={KINDS}
            onChange={(v) => {
              w.setMode(null);
              w.commit((p) => setPolarKind(p.polar, v as PolarKind));
            }}
          />
        </Field>
      </Fields>
      <MainStep
        id="polar-center-place"
        variant="primary"
        icon="place"
        hotkey="polarCenter"
        title={
          pie
            ? 'Click the middle of the pie or donut; it snaps onto the circle (Alt places it as clicked). Shortcut: {key}'
            : 'Click the center of the polar plot. Shortcut: {key}'
        }
        pressed={mode === 'center'}
        onClick={() => qctx.toggleMode('center')}
      >
        Place center
      </MainStep>
      <Hint id="polar-chart-hint">{!pie && polar.center ? angleText(polar) : ''}</Hint>
      {pie && ring ? (
        <Fields>
          <CircleField w={w} which="outer" value={ring.r1} />
          <CircleField w={w} which="hole" value={ring.r0} />
        </Fields>
      ) : null}
      {pie ? null : (
        <>
          <SplitActions>
            <Btn
              id="polar-radius-place"
              variant="primary"
              icon="place"
              hotkey="polarRadiusTicks"
              title="Click two labelled rings or radius ticks and type their values. Shortcut: {key}"
              pressed={mode === 'rtick'}
              onClick={() => qctx.toggleMode('rtick')}
            >
              Place radius ticks
            </Btn>
            <Btn
              id="polar-angle-place"
              variant="primary"
              icon="place"
              hotkey="polarAngleTicks"
              title="Click two labelled angles (anywhere on their spokes) and type their values. Shortcut: {key}"
              pressed={mode === 'atick'}
              onClick={() => qctx.toggleMode('atick')}
            >
              Place angle ticks
            </Btn>
          </SplitActions>
          <Fields>
            <Field label="Radius scale">
              <BoundSelect
                id="polar-radius-scale"
                value={polar.radial.scale}
                options={SCALES}
                onChange={(v) => w.commit((p) => (p.polar.radial.scale = v as 'linear' | 'log10'))}
              />
            </Field>
            <Field as="div" label="Radius values" title="Values of the two radius ticks">
              <TickValues w={w} which="radius" />
            </Field>
            <Field as="div" label="Angle values" title="Values of the two angle ticks">
              <TickValues w={w} which="angle" />
            </Field>
          </Fields>
        </>
      )}
      <Options summary="Options" note={polar.angleUnit === 'deg' ? 'degrees' : 'radians'}>
        <Fields>
          <Field label="Angle unit" title="Unit of angle tick values and of the angles in the results">
            <BoundSelect
              id="polar-angle-unit"
              value={polar.angleUnit}
              options={UNITS}
              onChange={(v) => w.commit((p) => (p.polar.angleUnit = v as 'deg' | 'rad'))}
            />
          </Field>
        </Fields>
      </Options>
    </>
  );
}
