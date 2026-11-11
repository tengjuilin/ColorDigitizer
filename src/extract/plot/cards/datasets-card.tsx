// The Plot tool's Datasets card: Add points (to the active legend group), the legend groups as chips, Add legend
// group and Pick color ("Pick legend group color" did not fit half the card), the active group's name, then (bar plots) the axes groups the points form,
// with their names, point counts and how many there are (Options), and Delete point for the selected one. In a
// bar plot a legend group has one point per axes group, its center value; error bar ends are legend groups of
// their own.
// In code a legend group is a series (`PlotSeries`) and an axes group a category (`PlotCategory`). Points are dragged on the
// image; Delete or Backspace removes the selected one. Read in render, write in handlers (docs/react.md, "The
// card pattern").
import { useLayoutEffect, useRef } from 'react';
import type { WorkspaceContext } from '../../../types/index.ts';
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
  Options,
  parseNumber,
  SplitActions,
} from '../../../ui/index.ts';
import { formatNumber } from '../../project/project-files.ts';
import { useBoundText } from '../../react/use-bound.ts';
import { useWorkspace } from '../../react/use-workspace.ts';
import { joinSummary } from '../../results-summary.ts';
import { axisValue, categoriesOf } from '../plot-model.ts';
import { usePlotTool } from './plot-context.ts';
import { flushPlotFocus } from './plot-focus.ts';

// Bar plots: a name per axes group (category) found, with how many points it holds.
function Categories({ w }: { w: WorkspaceContext }) {
  const plot = w.activePanel().plot;
  const { categories, of } = categoriesOf(plot);
  const counts = categories.map((_, i) => [...of.values()].filter((c) => c === i).length);
  const pushed = useRef(false);
  const count = (
    <Options summary="Axes groups" note={plot.categoryCount === null ? 'auto' : String(plot.categoryCount)}>
      <Fields>
        <Field
          label="Axes groups"
          title="How many axes groups there are; empty: as many as the legend group with the most points"
        >
          <BoundInput
            id="plot-category-count"
            kind="number"
            min={1}
            step={1}
            className="num"
            placeholder="auto"
            value={plot.categoryCount ?? ''}
            onCommit={(text) => {
              const v = parseNumber(text);
              w.commit((p) => {
                p.plot.categoryCount = v === null || v < 1 ? null : Math.round(v);
              });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </Field>
      </Fields>
    </Options>
  );
  if (!categories.length) return count;
  return (
    <>
      <table className="ticks">
        <thead>
          <tr>
            <th>Axes group</th>
            <th>Points</th>
          </tr>
        </thead>
        <tbody id="plot-categories">
          {categories.map((c, i) => (
            // Keyed by place: an axes group is its position in axis order.
            // biome-ignore lint/suspicious/noArrayIndexKey: categories have no ids
            <tr key={i} data-i={i}>
              <td>
                <BoundInput
                  kind="text"
                  spellCheck={false}
                  aria-label={`Name of axes group ${i + 1}`}
                  placeholder={`Axes group ${i + 1}`}
                  value={plot.categoryNames[i] ?? ''}
                  onFocus={() => {
                    pushed.current = false;
                  }}
                  onInput={(text) => {
                    const names = w.activePanel().plot.categoryNames;
                    if (!pushed.current) w.pushHistory();
                    pushed.current = true;
                    while (names.length <= i) names.push('');
                    names[i] = text;
                    w.changed({ light: true });
                  }}
                  onCommit={() => w.changed()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                  }}
                  title={c.name}
                />
              </td>
              <td className="num">{counts[i]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {count}
    </>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function DatasetsCard() {
  const { w } = useWorkspace({ section: 'sec-plot-data' });
  const pctx = usePlotTool();
  const plot = w.activePanel().plot;
  useLayoutEffect(flushPlotFocus);
  const mode = w.app.mode?.type;
  const active = pctx.activeSeries();
  const name = useBoundText((p, v) => {
    const s = p.plot.series.find((x) => x.id === active?.id);
    if (s) s.name = v;
  });
  const n = plot.points.length;
  const sel = plot.points.find((q) => q.id === pctx.state.selected);
  // The selected point's values, so a misplaced click shows at once.
  let selText = '';
  if (sel) {
    const series = plot.series.find((s) => s.id === sel.seriesId)?.name;
    if (plot.kind === 'bar') {
      const V = axisValue(plot, 'value');
      const { categories, of } = categoriesOf(plot);
      selText = joinSummary([series, categories[of.get(sel.id) ?? -1]?.name, V && `value ${formatNumber(V(sel))}`]);
    } else {
      const X = axisValue(plot, 'x');
      const Y = axisValue(plot, 'y');
      selText = joinSummary([series, X && `x ${formatNumber(X(sel))}`, Y && `y ${formatNumber(Y(sel))}`]);
    }
  }
  return (
    <>
      <CardHead
        title="Datasets"
        badge={{
          id: 'plot-data-state',
          text: n
            ? `${plural(plot.series.length, 'legend group', 'legend groups')} · ${plural(n, 'point', 'points')}`
            : 'no points',
          ok: n > 0,
        }}
        actions={
          <IconBtn
            id="series-delete"
            variant="danger"
            icon="trash"
            label="Delete the legend group"
            hidden={!active}
            onClick={() => {
              if (!active) return;
              w.commit((p) => {
                p.plot.series = p.plot.series.filter((s) => s.id !== active.id);
                p.plot.points = p.plot.points.filter((q) => q.seriesId !== active.id);
              });
              pctx.setActiveSeries(null);
              w.toast(`Legend group "${active.name}" deleted. Undo brings it back.`);
            }}
          />
        }
      />
      <Hint id="plot-data-selected">{selText}</Hint>
      <MainStep
        id="plot-add-points"
        variant="primary"
        icon="place"
        hotkey="plotAddPoints"
        title={
          plot.kind === 'bar'
            ? 'Click the active legend group’s center value in each axes group (bar top, mean, median); error bar ends go in a legend group of their own. Shortcut: {key}'
            : 'Click each point of the active legend group. Shortcut: {key}'
        }
        pressed={mode === 'point'}
        onClick={() => pctx.toggleMode('point')}
      >
        Add points
      </MainStep>
      <ChipList id="series-list" aria-label="Legend groups">
        {plot.series.map((s) => (
          <Chip
            key={s.id}
            pressed={s.id === active?.id}
            icon={<span className="swatch" style={{ background: pctx.seriesColor(s.id) }} />}
            meta={String(plot.points.filter((q) => q.seriesId === s.id).length)}
            title="New points go to this legend group"
            onClick={() => pctx.setActiveSeries(s.id)}
          >
            {s.name}
          </Chip>
        ))}
      </ChipList>
      <SplitActions>
        <Btn
          id="series-add"
          icon="plus"
          title="Add a legend group, one per legend entry"
          onClick={() => pctx.addSeries()}
        >
          Add legend group
        </Btn>
        <Btn
          id="series-pick-color"
          icon="detect"
          hotkey="plotPickColor"
          title="Click a legend swatch or a mark to give the active legend group its color. Shortcut: {key}"
          pressed={mode === 'pickColor'}
          onClick={() => pctx.toggleMode('pickColor')}
        >
          Pick color
        </Btn>
      </SplitActions>
      {active ? (
        <Fields id="series-edit">
          <Field label="Name">
            <BoundInput
              key={active.id}
              id="series-name"
              kind="text"
              spellCheck={false}
              value={active.name}
              {...name}
              onKeyDown={(e) => {
                // Enter hands the keys back to the image, so the next hotkey (A, P) is not typed into the name.
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
          </Field>
        </Fields>
      ) : null}
      {plot.kind === 'bar' ? <Categories w={w} /> : null}
      <Actions>
        <Btn
          id="plot-point-delete"
          variant="danger"
          icon="trash"
          title="Delete the selected point (Delete or Backspace; ⌫ on a Mac)"
          disabled={!sel}
          onClick={() => pctx.deleteSelected()}
        >
          Delete point
        </Btn>
      </Actions>
    </>
  );
}
