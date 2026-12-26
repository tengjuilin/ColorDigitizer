// The Polar tool's second card, by chart type. Pie: Slices (Detect slices, Add boundaries, the slices in row order
// with their color, name and share, the ring total that turns shares into values, Delete boundary). Polar scatter:
// Series (Add points to the active series, the series as chips, Add series and Pick color, its name, Delete point),
// as the Plot tool's Datasets card.
// Read in render, write in handlers (docs/react.md, "The card pattern").
import { useLayoutEffect, useRef } from 'react';
import { useBoundText } from '@/core/react/use-bound.ts';
import { useWorkspace } from '@/core/react/use-workspace.ts';
import type { WorkspaceContext } from '@/shared/types/index.ts';
import {
  Actions,
  BoundInput,
  Btn,
  CardHead,
  Chip,
  ChipList,
  Field,
  Fields,
  Hint,
  IconBtn,
  MainStep,
  parseNumber,
  SplitActions,
} from '@/shared/ui/index.ts';
import { joinSummary } from '@/shared/utils/results-summary.ts';
import { formatNumber } from '@/shared/utils/tables.ts';
import { orderedSlices, polarCoords } from '../polar-model.ts';
import type { PolarToolContext } from '../polar-tool.ts';
import { usePolarTool } from './polar-context.ts';
import { flushPolarFocus } from './polar-focus.ts';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const hex = (rgb: number[]) => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;

function Slices({ w, qctx }: { w: WorkspaceContext; qctx: PolarToolContext }) {
  const polar = w.activePanel().polar;
  const mode = w.app.mode?.type;
  const rows = orderedSlices(polar);
  const ring = polar.rings[0];
  const sel = qctx.state.selected;
  const pushed = useRef(false);
  return (
    <>
      <CardHead
        title="Slices"
        badge={{
          id: 'polar-data-state',
          text: rows.length ? plural(rows.length, 'slice', 'slices') : 'no slices',
          ok: rows.length > 0,
        }}
      />
      <MainStep
        id="polar-detect"
        variant="primary"
        icon="detect"
        hotkey="polarDetect"
        title="Find the slices from their colors; replaces the slices there are. Shortcut: {key}"
        disabled={!ring}
        onClick={() => qctx.detectSlices()}
      >
        Detect slices
      </MainStep>
      <SplitActions>
        <Btn
          id="polar-boundary-add"
          icon="plus"
          hotkey="polarBoundary"
          title="Click on a slice boundary to split a slice there; drag a boundary's handle to move it. Shortcut: {key}"
          disabled={!ring}
          pressed={mode === 'boundary'}
          onClick={() => qctx.toggleMode('boundary')}
        >
          Add boundaries
        </Btn>
        <Btn
          id="polar-boundary-delete"
          variant="danger"
          icon="trash"
          title="Delete the selected boundary: its two slices become one (Delete or Backspace; ⌫ on a Mac)"
          disabled={sel?.kind !== 'edge'}
          onClick={() => qctx.deleteSelected()}
        >
          Delete boundary
        </Btn>
      </SplitActions>
      {rows.length ? (
        <table className="ticks">
          <thead>
            <tr>
              <th>#</th>
              <th>Name</th>
              <th>%</th>
            </tr>
          </thead>
          <tbody id="polar-slices">
            {rows.map(({ slice: s, index, name }) => (
              <tr key={s.id} data-id={s.id} aria-selected={sel?.kind === 'slice' && sel.id === s.id}>
                <td className="num">
                  <span className="swatch" style={{ background: hex(s.rgb) }} /> {index + 1}
                </td>
                <td>
                  <BoundInput
                    kind="text"
                    spellCheck={false}
                    data-id={s.id}
                    aria-label={`Name of slice ${index + 1}`}
                    placeholder={name}
                    value={s.name}
                    onFocus={() => {
                      pushed.current = false;
                      qctx.select({ kind: 'slice', id: s.id });
                    }}
                    onInput={(text) => {
                      const live = w.activePanel().polar.slices.find((x) => x.id === s.id);
                      if (!live) return;
                      if (!pushed.current) w.pushHistory();
                      pushed.current = true;
                      live.name = text;
                      w.changed({ light: true });
                    }}
                    onCommit={() => w.changed()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur();
                    }}
                  />
                </td>
                <td className="num">{(((s.a1 - s.a0) / (2 * Math.PI)) * 100).toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {ring ? (
        <Fields>
          <Field label="Ring total" title="What the whole ring stands for, so each slice's value is its share × total">
            <BoundInput
              id="polar-ring-total"
              kind="number"
              step="any"
              className="num"
              placeholder="none"
              value={ring.total ?? ''}
              onCommit={(text) => {
                const v = parseNumber(text);
                // Only a change is an undo step (tabbing through the card commits too).
                if (v === (w.activePanel().polar.rings[0]?.total ?? null)) return;
                w.commit((p) => {
                  const r = p.polar.rings[0];
                  if (r) r.total = v;
                });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
          </Field>
        </Fields>
      ) : null}
    </>
  );
}

function SeriesBody({ w, qctx }: { w: WorkspaceContext; qctx: PolarToolContext }) {
  const polar = w.activePanel().polar;
  const mode = w.app.mode?.type;
  const active = qctx.activeSeries();
  const name = useBoundText((p, v) => {
    const s = p.polar.series.find((x) => x.id === active?.id);
    if (s) s.name = v;
  });
  const n = polar.points.length;
  const sel = qctx.state.selected;
  const point = sel?.kind === 'point' ? polar.points.find((q) => q.id === sel.id) : undefined;
  // The selected point's values, so a misplaced click shows at once.
  const coords = point ? polarCoords(polar, point) : null;
  const deg = polar.angleUnit === 'deg' ? '°' : '';
  const selText = point
    ? joinSummary([
        polar.series.find((s) => s.id === point.seriesId)?.name,
        coords && `θ ${formatNumber(coords.theta)}${deg}`,
        coords && `r ${formatNumber(coords.r)}`,
      ])
    : '';
  return (
    <>
      <CardHead
        title="Series"
        badge={{
          id: 'polar-data-state',
          text: n
            ? `${plural(polar.series.length, 'series', 'series')} · ${plural(n, 'point', 'points')}`
            : 'no points',
          ok: n > 0,
        }}
        actions={
          <IconBtn
            id="polar-series-delete"
            variant="danger"
            icon="trash"
            label="Delete the series"
            hidden={!active}
            onClick={() => {
              if (!active) return;
              w.commit((p) => {
                p.polar.series = p.polar.series.filter((s) => s.id !== active.id);
                p.polar.points = p.polar.points.filter((q) => q.seriesId !== active.id);
              });
              qctx.setActiveSeries(null);
              w.toast(`Series "${active.name}" deleted. Undo brings it back.`);
            }}
          />
        }
      />
      <Hint id="polar-data-selected">{selText}</Hint>
      <MainStep
        id="polar-add-points"
        variant="primary"
        icon="place"
        hotkey="polarAddPoints"
        title="Click each point of the active series. Shortcut: {key}"
        disabled={!polar.center}
        pressed={mode === 'polarPoint'}
        onClick={() => qctx.toggleMode('polarPoint')}
      >
        Add points
      </MainStep>
      <ChipList id="polar-series-list" aria-label="Series">
        {polar.series.map((s) => (
          <Chip
            key={s.id}
            pressed={s.id === active?.id}
            icon={<span className="swatch" style={{ background: qctx.seriesColor(s.id) }} />}
            meta={String(polar.points.filter((q) => q.seriesId === s.id).length)}
            title="New points go to this series"
            onClick={() => qctx.setActiveSeries(s.id)}
          >
            {s.name}
          </Chip>
        ))}
      </ChipList>
      <SplitActions>
        <Btn id="polar-series-add" icon="plus" title="Add a series, one per legend entry" onClick={qctx.addSeries}>
          Add series
        </Btn>
        <Btn
          id="polar-series-pick-color"
          icon="detect"
          hotkey="polarPickColor"
          title="Click a legend swatch or a mark to give the active series its color. Shortcut: {key}"
          pressed={mode === 'polarPickSeries'}
          onClick={() => qctx.toggleMode('polarPickSeries')}
        >
          Pick color
        </Btn>
      </SplitActions>
      {active ? (
        <Fields id="polar-series-edit">
          <Field label="Name">
            <BoundInput
              key={active.id}
              id="polar-series-name"
              kind="text"
              spellCheck={false}
              value={active.name}
              {...name}
              onKeyDown={(e) => {
                // Enter hands the keys back to the image, so the next hotkey is not typed into the name.
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
          </Field>
        </Fields>
      ) : null}
      <Actions>
        <Btn
          id="polar-point-delete"
          variant="danger"
          icon="trash"
          title="Delete the selected point (Delete or Backspace; ⌫ on a Mac)"
          disabled={!point}
          onClick={() => qctx.deleteSelected()}
        >
          Delete point
        </Btn>
      </Actions>
    </>
  );
}

export function PolarDataCard() {
  const { w } = useWorkspace({ section: 'sec-polar-data' });
  const qctx = usePolarTool();
  useLayoutEffect(flushPolarFocus);
  return w.activePanel().polar.kind === 'pie' ? <Slices w={w} qctx={qctx} /> : <SeriesBody w={w} qctx={qctx} />;
}
