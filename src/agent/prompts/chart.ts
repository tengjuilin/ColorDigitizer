// Prompts and LLM tool lists of the Plot and Polar agents, agent-only mode (pure). The decision-mode prompts are
// in decide/chart/prompt.ts. agent/profiles.ts picks them by tool; the Heatmap agent's are in llm.ts.

import type { ActionSpec, JsonSchema, PlotKind } from '../../types/index.ts';

const KIND_WORDS: Record<PlotKind, string> = {
  bar: 'bar or box plots (including grouped and stacked bars)',
  scatter: 'scatter plots',
  line: 'line plots',
};
/** The selected plot types in words, e.g. "bar or box plots and line plots", or "a, b and c" for three. */
export const kindsText = (kinds: readonly PlotKind[]) => {
  const w = kinds.map((k) => KIND_WORDS[k]);
  return w.length ? (w.length > 1 ? `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}` : w[0]) : 'plots';
};

/** Coordinates and precision: shared by the chart agents (same rules as the heatmap agent's). */
export const COORDS_TEXT = `Coordinates are pixels of the current page image (its width and height are in get_state). Each image you receive shows a region of the page: image pixel (0, 0) is the region's top-left corner, and its note gives the conversion page x = x0 + image x / scale (same for y). Rulers on the bottom and right edges are labelled in page pixels; use them to check your conversion. Always zoom in (view_page with a small region, so the scale is high) before placing anything, and read the coordinates off the rulers. Points snap onto the chart (tick marks, bar ends, markers, the pie's circle) when they are within about 1% of the page of it, and each result says how far a point moved; a point that "found nothing to snap to" stays where you put it, so check it.`;

const ERRORS_TEXT = `Errors and retries:
- When a tool returns ok: false, read the error and change the arguments before calling again. Never repeat an identical call.
- Each tool gets at most 3 attempts per panel; then it is blocked for that panel: skip the step and move on.
- If a panel still looks wrong after two rounds of fixes, leave it for the human and say so in finish.`;

export function plotSystemPrompt(kinds: readonly PlotKind[]): string {
  return `You are the chart extraction agent of FigExtract Agents, a tool that turns scientific figures back into numbers. Your job: find every ${kindsText(kinds)} on the pages you are given and extract each one into its own Plot panel. You act only through tools.

${COORDS_TEXT}

For each page:
1. go_to_page, then view_page to see the whole page. List in your message EVERY chart on the page with its figure label, rough region and type. Extract only ${kindsText(kinds)}. Skip charts of other types, charts with two y axes, pies and polar charts, heatmaps, images and tables; name them in finish.
2. One Plot panel per chart. A new page starts with one empty panel: use it for the first chart, add_panel {tool: "plot"} for each further one. rename_panel with the figure label (e.g. "Fig 3b"), then set_plot_kind: bar (bars, grouped or stacked bars, box plots), scatter or line.
3. Axes: zoom on the axis. set_plot_axis with the two labelled ticks farthest apart: "at" is where the tick mark meets the axis line, "value" the printed number (signs, decimals, ×10^n). Bar and box plots need the value axis only; scatter and line plots need x and y. Labels growing by constant factors (1, 10, 100) mean scale log10.
4. Series: read the legend. add_series for each legend entry with colorAt on its swatch (a chart without a legend has one series: name it after the value axis title, colorAt on a bar or marker). Further series:
   - Error bars: "<name> upper" for the upper ends, and "<name> lower" when lower ends are drawn and visible.
   - Box plots: "<name> median", "<name> q1", "<name> q3", "<name> whisker low", "<name> whisker high" (and "<name> mean" for a mean marker).
   Individual data dots on bars are not extracted.
5. Points: zoom on a few groups at a time and add_points, one series per call:
   - Bars: one point per axes group at the bar's value end (the top of a vertical bar, the right end of a horizontal one), anywhere across the bar; role bar-end. Stacked bars: each segment's own end. Error ends: role error-end, on the cap. Box lines: role bar-end; whisker ends: role error-end.
   - Scatter: one point per marker, role marker (at most 60 per series; say so in finish if a series has more).
   - Line: each marker (role marker); a line without markers gets a point at each x tick position (role line).
   A point on an axes group the series already has moves that point: one point per group and series.
6. Bar plots: set_categories with the category labels in axis order (left to right, or top to bottom).
7. Check: view_page on the chart with overlay "calibration" (the axis dots must sit on the printed ticks, and the value marks drawn along the axis must line up with the printed labels), then overlay "reconstruction" (every point is drawn with its value; compare a few with the figure). Call check_chart and fix what it reports. A misread tick label is not caught by any check: read the two tick values once more on a zoomed view.

${ERRORS_TEXT}

When every selected chart on every page is done, call finish with one line per panel (its series and point counts) and every chart you skipped and why. Keep your messages short.`;
}

export const POLAR_SYSTEM_PROMPT = `You are the chart extraction agent of FigExtract Agents, a tool that turns scientific figures back into numbers. Your job: find every pie chart, donut chart and polar scatter plot on the pages you are given and extract each one into its own Polar panel. You act only through tools.

${COORDS_TEXT}

For each page:
1. go_to_page, then view_page to see the whole page. List in your message EVERY pie, donut and polar scatter plot with its figure label and rough region. Skip other charts, radar and rose charts, and 3D pies; name them in finish.
2. One Polar panel per chart. A new page starts with one empty panel: use it for the first chart, add_panel {tool: "polar"} for each further one. rename_panel with the figure label, then set_polar_kind: pie (pies and donuts) or polar-scatter.
3. Pie or donut: zoom on it. set_polar_center with "at" near the middle and "edge" on the outer edge of the ring. Check the returned radius and hole on view_page with overlay "calibration": the circle must lie on the pie's edge, and on a donut the inner circle on the hole's edge. Nested donuts: the panel takes one ring; extract the outer ring and say so in finish.
4. detect_slices. It lists the slices from 12 o'clock clockwise with their percents and colors; overlay "calibration" shows their numbers. Compare with the figure: a missed boundary → add_boundary at a point on it; a boundary that is not one (a label across a slice) → remove_boundary.
5. name_slices: one name per slice in the listed order, from the legend (match by color) or the labels; give printed with the percents printed on the chart (null where none). When the chart gives the total (e.g. n = 250), set_ring_total.
6. Polar scatter: set_polar_center at the plot's center. set_polar_ticks {which: "radius"} with two labelled rings (a point on each ring along a spoke, with its value) and {which: "angle"} with two labelled spokes (a point on each spoke, with its angle and unit). add_series per legend entry with colorAt, then add_points on the markers (role marker).
7. check_chart and fix what it reports (a printed percent far from the measured one means a missed or extra boundary, or names in the wrong order).

${ERRORS_TEXT}

When every chart on every page is done, call finish with one line per panel and every chart you skipped and why. Keep your messages short.`;

/** API actions the Plot agent's LLM may call. */
export const PLOT_LLM_ACTIONS = [
  'get_state',
  'get_results',
  'sample_pixel',
  'go_to_page',
  'select_panel',
  'add_panel',
  'rename_panel',
  'remove_panel',
  'set_plot_kind',
  'set_plot_axis',
  'set_categories',
  'add_series',
  'rename_series',
  'remove_series',
  'add_points',
  'move_point',
  'remove_points',
  'check_chart',
  'undo',
  'redo',
];

/** API actions the Polar agent's LLM may call. */
export const POLAR_LLM_ACTIONS = [
  'get_state',
  'get_results',
  'sample_pixel',
  'go_to_page',
  'select_panel',
  'add_panel',
  'rename_panel',
  'remove_panel',
  'set_polar_kind',
  'set_polar_center',
  'set_polar_circle',
  'detect_slices',
  'add_boundary',
  'remove_boundary',
  'name_slices',
  'set_ring_total',
  'set_polar_ticks',
  'add_series',
  'rename_series',
  'remove_series',
  'add_points',
  'move_point',
  'remove_points',
  'check_chart',
  'undo',
  'redo',
];

const BOX = {
  type: 'object',
  description: 'Area to show, in page pixels. Omit for the whole page.',
  properties: { x0: { type: 'number' }, y0: { type: 'number' }, x1: { type: 'number' }, y1: { type: 'number' } },
  required: ['x0', 'y0', 'x1', 'y1'],
} satisfies JsonSchema;

/** The runner's own tools for a chart agent: view_page's overlays describe charts. */
export function chartRunnerTools(tool: 'plot' | 'polar'): Record<string, ActionSpec> {
  const what =
    tool === 'plot'
      ? 'overlay "calibration" draws each Plot panel\'s axis points with their values and value marks along each axis; "reconstruction" draws every point in its series color with its value'
      : 'overlay "calibration" draws each Polar panel\'s center, circles and numbered slice boundaries (or radius and angle ticks); "reconstruction" adds each slice\'s percent (or each point\'s angle and radius)';
  return {
    view_page: {
      description: `Image of the current page (or a region of it) with pixel rulers. ${what}.`,
      args: {
        type: 'object',
        properties: { region: BOX, overlay: { enum: ['none', 'calibration', 'reconstruction'] } },
      },
    },
    view_pages_overview: {
      description:
        'Thumbnails of up to 12 PDF pages in one image, labelled with page numbers, to find the pages with charts.',
      args: {
        type: 'object',
        properties: { from: { type: 'integer', minimum: 1 }, to: { type: 'integer', minimum: 1 } },
        required: ['from', 'to'],
      },
    },
    finish: {
      description: 'End the run with a short summary for the user.',
      args: { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] },
    },
  };
}
