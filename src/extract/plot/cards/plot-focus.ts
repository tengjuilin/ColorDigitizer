// Moving the focus into a Plot card after an action on the image: a new axis point's value field, a new
// series' name. The field may not be rendered yet (the commit re-renders the card), so the request waits for
// the card's next layout effect (flushPlotFocus); it ends after that render, found or not.

let pending: { selector: string; select: boolean } | null = null;

export function flushPlotFocus() {
  const p = pending;
  pending = null;
  if (!p) return;
  const input = document.querySelector<HTMLInputElement>(p.selector);
  input?.focus();
  if (p.select) input?.select();
}

/** Focus the input at `selector` (select its text with `select`), now or after the next card render. */
export function focusPlotField(selector: string, select: boolean) {
  pending = { selector, select };
  flushPlotFocus();
  if (!document.querySelector(selector)) pending = { selector, select };
}
