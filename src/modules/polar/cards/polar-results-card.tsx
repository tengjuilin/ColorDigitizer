// The Polar tool's Results card: the summary, the table (pie: one row per slice; polar scatter: one row per point),
// Download CSV and Copy table. Same layout as every Results card (docs/ui.md, section 3).

import { useWorkspace } from '@/core/react/use-workspace.ts';
import type { PolarResult } from '@/shared/types/index.ts';
import { Btn, CardHead, DataTable, Hint, MainStep, Notice, SplitActions } from '@/shared/ui/index.ts';
import { copyTable, downloadCsv } from '@/shared/utils/results-actions.ts';
import { joinSummary } from '@/shared/utils/results-summary.ts';
import { csvText, formatNumber, tsvText } from '@/shared/utils/tables.ts';
import { polarTable } from '../polar-files.ts';

const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

function summaryText(r: PolarResult, nSeries: number) {
  if (r.kind === 'pie') {
    const total = r.slices.reduce((s, x) => s + x.percent, 0);
    return joinSummary([n(r.slices.length, 'slice', 'slices'), r.slices.length > 0 && `${formatNumber(total)}%`]);
  }
  const rs = r.points.map((p) => p.r).filter((v): v is number => v !== null && Number.isFinite(v));
  return joinSummary([
    n(r.points.length, 'point', 'points'),
    n(nSeries, 'series', 'series'),
    rs.length > 0 && `r ${formatNumber(Math.min(...rs))} – ${formatNumber(Math.max(...rs))}`,
  ]);
}

export function PolarResultsCard() {
  const { w } = useWorkspace({ section: 'sec-polar-results' });
  const panel = w.activePanel();
  // A render queued before a tool switch can see another tool's panel.
  const res = (panel.tool === 'polar' ? w.resultFor(panel) : { error: '' }) as PolarResult | { error: string };
  const ok = !res.error;
  const r = res as PolarResult;
  const live = () => {
    const p = w.activePanel();
    const x = w.resultFor(p) as PolarResult;
    return x.error ? null : { p, x };
  };
  return (
    <>
      <CardHead title="Results" />
      <Notice id="polar-problem">{res.error || ''}</Notice>
      <Notice id="polar-axis-hint">{ok ? r.axisProblems.join(' ') : ''}</Notice>
      <Hint id="polar-summary">{ok ? summaryText(r, panel.polar.series.length) : ''}</Hint>
      {ok ? <DataTable id="polar-table" rows={polarTable(panel, r)} /> : null}
      <MainStep
        id="polar-dl-csv"
        variant="primary"
        icon="download"
        title="One row per slice (pie) or per point (polar scatter), as in the table"
        disabled={!ok}
        onClick={() => {
          const l = live();
          if (l) downloadCsv(w, l.p, csvText(polarTable(l.p, l.x)), '_polar');
        }}
      >
        Download CSV
      </MainStep>
      <SplitActions>
        <Btn
          id="polar-copy-tsv"
          icon="copy"
          title="Copy the table to paste into a spreadsheet"
          disabled={!ok}
          onClick={() => {
            const l = live();
            if (l) void copyTable(w, tsvText(polarTable(l.p, l.x)));
          }}
        >
          Copy table
        </Btn>
      </SplitActions>
    </>
  );
}
