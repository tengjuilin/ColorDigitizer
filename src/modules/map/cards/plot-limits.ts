// Map tool, the value axis of the profile plot: typed limits (Y axis options) over the range of the data. Pure.

/** Typed ends of the plot's value axis, in plotted (normalized) values; null follows the data. */
export interface PlotLimits {
  min: number | null;
  max: number | null;
}

export const AUTO_LIMITS: Readonly<PlotLimits> = { min: null, max: null };

/** Both ends typed, but not in increasing order: the plot then ignores them. */
export const limitsReversed = ({ min, max }: PlotLimits) => min !== null && max !== null && min >= max;

/** The value axis to draw: the typed ends, and the range of the data for the others. Always lo < hi. */
export function plotRange([lo, hi]: [number, number], limits: PlotLimits): [number, number] {
  const { min, max } = limitsReversed(limits) ? AUTO_LIMITS : limits;
  // One typed end beyond all the data: keep the data's span, so the axis does not flip.
  const span = hi - lo || 1;
  let y0 = min ?? lo;
  let y1 = max ?? hi;
  if (y0 >= y1 && min !== null) y1 = y0 + span;
  else if (y0 >= y1 && max !== null) y0 = y1 - span;
  return y1 - y0 < 1e-12 ? [y0 - 0.5, y1 + 0.5] : [y0, y1];
}

/** The note beside "Y axis options". */
export function limitsNote(limits: PlotLimits): string {
  if (limitsReversed(limits) || (limits.min === null && limits.max === null)) return 'auto';
  return `${limits.min ?? 'auto'} – ${limits.max ?? 'auto'}`;
}
