// The Plot tool's Results card: the summary, the table (one row per point), Download CSV (wide: a row per
// category, or a column pair per series), Long CSV and Copy table. Same layout as every Results card
// (docs/ui.md, section 3).

import { useWorkspace } from '@/core/react/use-workspace.ts';
import type { Panel, PlotResult } from '@/shared/types/index.ts';
import { Btn, CardHead, DataTable, Hint, MainStep, Notice, SplitActions } from '@/shared/ui/index.ts';
import { copyTable, downloadCsv } from '@/shared/utils/results-actions.ts';
import { joinSummary } from '@/shared/utils/results-summary.ts';
import { csvText, formatNumber, tsvText } from '@/shared/utils/tables.ts';
import { plotTable, plotWideTable } from '../plot-files.ts';

function summaryText(r: PlotResult, nSeries: number) {
  const values = r.points.map((p) => (r.kind === 'bar' ? p.value : p.y));
  const finite = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return joinSummary([
    n(r.points.length, 'point', 'points'),
    n(nSeries, 'legend group', 'legend groups'),
    r.kind === 'bar' && n(r.categories.length, 'axes group', 'axes groups'),
    finite.length > 0 && `range ${formatNumber(Math.min(...finite))} – ${formatNumber(Math.max(...finite))}`,
  ]);
}

// Legend groups with two points in one axes group: the wide CSV leaves those cells empty.
function clashText(r: PlotResult, panel: Panel) {
  if (!r.clashes.length) return '';
  const name = (id: string) => panel.plot.series.find((s) => s.id === id)?.name ?? id;
  const each = r.clashes.map(
    (c) =>
      `${name(c.seriesId)} has ${c.count} points in ${r.categories[c.category]?.name ?? `Axes group ${c.category + 1}`}`,
  );
  return `${each.join('; ')}. Delete one or set the number of axes groups.`;
}

export function PlotResultsCard() {
  const { w } = useWorkspace({ section: 'sec-plot-results' });
  const panel = w.activePanel();
  // A render queued before a tool switch can see another tool's panel.
  const res = (panel.tool === 'plot' ? w.resultFor(panel) : { error: '' }) as PlotResult | { error: string };
  const ok = !res.error;
  const r = res as PlotResult;
  const live = () => {
    const p = w.activePanel();
    const x = w.resultFor(p) as PlotResult;
    return x.error ? null : { p, x };
  };
  return (
    <>
      <CardHead title="Results" />
      <Notice id="plot-problem">{res.error || ''}</Notice>
      <Notice id="plot-axis-hint">{ok ? r.axisProblems.join(' ') : ''}</Notice>
      <Notice id="plot-clash">{ok ? clashText(r, panel) : ''}</Notice>
      <Hint id="plot-summary">{ok ? summaryText(r, panel.plot.series.length) : ''}</Hint>
      {ok ? <DataTable id="plot-table" rows={plotTable(panel, r)} /> : null}
      <MainStep
        id="plot-dl-csv"
        variant="primary"
        icon="download"
        title="One row per axes group and a column per legend group (bar or box), or an x and y column pair per legend group (scatter, line)"
        disabled={!ok}
        onClick={() => {
          const l = live();
          if (l) downloadCsv(w, l.p, csvText(plotWideTable(l.p, l.x)), '_plot');
        }}
      >
        Download CSV
      </MainStep>
      <SplitActions>
        <Btn
          id="plot-dl-long"
          icon="download"
          title="One row per point, as in the table"
          disabled={!ok}
          onClick={() => {
            const l = live();
            if (l) downloadCsv(w, l.p, csvText(plotTable(l.p, l.x)), '_long');
          }}
        >
          Long CSV
        </Btn>
        <Btn
          id="plot-copy-tsv"
          icon="copy"
          title="Copy the table to paste into a spreadsheet"
          disabled={!ok}
          onClick={() => {
            const l = live();
            if (l) void copyTable(w, tsvText(plotTable(l.p, l.x)));
          }}
        >
          Copy table
        </Btn>
      </SplitActions>
    </>
  );
}
