// Moving the focus to a new axis tick's value field (kept apart from axes-card.tsx so
// that file exports only the component). A caller names the row; the Axes card flushes the request in a layout
// effect after the render that shows it; the request ends after that render, found or not.
import type { AxisKey } from './chart-axis.ts';

let pending: { selector: string; select: boolean } | null = null;

export function flushAxisTickFocus() {
  const p = pending;
  pending = null;
  if (!p) return;
  const input = document.querySelector<HTMLInputElement>(p.selector);
  input?.focus();
  if (p.select) input?.select();
}

function focusRow(selector: string, select: boolean) {
  pending = { selector, select };
  flushAxisTickFocus();
  if (!document.querySelector(selector)) pending = { selector, select };
}

/** Focus tick `id`'s value after a commit added it; waits for the render if the row is not there yet. */
export function focusAxisTick(key: AxisKey, id: string) {
  focusRow(`#axis-${key}-ticks tr[data-id="${id}"] input`, false);
}
