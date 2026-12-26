// Tables as text (pure): number formatting, CSV and tab-separated text, and names that are safe for files.

export function formatNumber(v: number | null | undefined) {
  if (!Number.isFinite(v)) return '';
  return String(Number((v as number).toPrecision(6)));
}

export function csvEscape(v: unknown) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvLine = (cells: unknown[]) => cells.map(csvEscape).join(',');

// A Results card's table as rows of cells (header row first), so its Download CSV and its Copy table
// write the same layout: csvText for the file, tsvText for the clipboard.
export type TextTable = unknown[][];

/** A table as CSV, one line per row, with a final newline. */
export function csvText(table: TextTable) {
  return `${table.map(csvLine).join('\n')}\n`;
}

/** A table as tab-separated text for a spreadsheet; a tab or line break inside a cell becomes a space. */
export function tsvText(table: TextTable) {
  return table.map((cells) => cells.map((c) => String(c ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
}

export function safeFileName(name: unknown) {
  const s = String(name)
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return s || 'untitled';
}
