// A results table from a TextTable (header row, then data rows), as the chart tools' Results cards show it.
// Rows past `max` are left out of the view (the CSVs have them all) and counted in a last row. Cells carry
// data-r / data-c so use-table-hover.ts can link a row to the image.
import type { ReactNode } from 'react';

export function DataTable({
  id,
  rows,
  max = 200,
  title,
}: {
  id?: string;
  /** Header row first; cells are strings or numbers (formatted by the caller). */
  rows: unknown[][];
  max?: number;
  title?: string;
}) {
  if (rows.length < 2) return null;
  const [head, ...body] = rows;
  const shown = body.slice(0, max);
  const cell = (v: unknown): ReactNode => (v === null || v === undefined ? '' : String(v));
  return (
    <div className="table-wrap">
      <table id={id} className="result-table" title={title}>
        <thead>
          <tr>
            {head.map((h, c) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: columns have no identity but their place
              <th key={c}>{cell(h)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional (a table of values)
            <tr key={i}>
              {r.map((v, c) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: as above
                <td key={c} data-r={i} data-c={c}>
                  {cell(v)}
                </td>
              ))}
            </tr>
          ))}
          {body.length > shown.length ? (
            <tr className="more">
              <td colSpan={head.length}>{`${body.length - shown.length} more rows in the CSV`}</td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}
