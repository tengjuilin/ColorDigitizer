// @vitest-environment jsdom
// The Axes card of the Plot tool: what typing a value does to the point's default.
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, test } from 'vitest';
import { createProject } from '@/core/project/project.ts';
import { WsContext } from '@/core/react/use-workspace.ts';
import { notify } from '@/core/workspace/store.ts';
import { PlotAxesCard } from '@/modules/plot/cards/plot-axes-card.tsx';
import { setPlotToolContext } from '@/modules/plot/cards/plot-context.ts';
import { addAxisPoint } from '@/modules/plot/plot-edit.ts';
import type { PlotToolContext } from '@/modules/plot/plot-tool.ts';
import type { Workspace, WorkspaceContext } from '@/shared/types/index.ts';

afterEach(cleanup);

function setup() {
  const project = createProject('plot');
  project.activePanelId = project.panels[0].id;
  const w = {
    app: { project, sourceCanvas: {}, mode: null },
    tool: () => ({ kind: 'plot', sections: ['sec-plot-axes'] }),
    activePanel: () => project.panels[0],
    pushHistory: () => {},
    changed: (o?: { light?: boolean }) => notify({ light: o?.light }),
  };
  setPlotToolContext({ toggleMode: () => {} } as unknown as PlotToolContext);
  render(
    <WsContext.Provider value={{ ws: w as unknown as Workspace, w: w as unknown as WorkspaceContext }}>
      <PlotAxesCard />
    </WsContext.Provider>,
  );
  const { plot } = project.panels[0];
  const place = (y: number) =>
    act(() => {
      addAxisPoint(plot, 'value', { x: 50, y });
      notify();
    });
  return { plot, place };
}
const values = () => plotValues().map((i) => i.value);
const plotValues = () => [...document.querySelectorAll<HTMLInputElement>('#plot-value-values input')];

test('a 0 typed over the default 0 of the top tick stays there', () => {
  const { plot, place } = setup();
  place(40);
  const top = plotValues()[0];
  assert.equal(top.value, '0');
  // The text does not change, so React fires no change event.
  fireEvent.focus(top);
  act(() => {
    top.dispatchEvent(new Event('input', { bubbles: true }));
  });
  place(438);
  assert.deepEqual(
    plot.value.points.map((k) => [k.y, k.value]),
    [
      [40, 0],
      [438, 1],
    ],
  );
});

test('untouched defaults still go low end first', () => {
  const { place } = setup();
  place(40);
  place(438);
  assert.deepEqual(values(), ['0', '1']);
});
