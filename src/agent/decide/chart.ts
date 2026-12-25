// Agent decision mode for the Plot and Polar agents (pure): the LLM's prompts, its decision tools, and the typed
// questions asked of the decision model (Jev). Jev answers boxes; the app turns them into exact geometry (axis
// lines and tick marks, bar ends and markers through snapChartPoint, the pie's circle) and the LLM reads text
// (tick values, legend entries, category and slice names). decision-tools-chart.ts runs the tools.

import type { ActionArgs, ActionSpec, DecisionQuestion, JsonSchema, LlmTool, PlotKind } from '../../types/index.ts';
import { boxSchema, RUNNER_TOOLS, toLlmTool } from '../llm.ts';
import { COORDS_TEXT, chartRunnerTools, kindsText } from '../prompts/chart.ts';
import { AGENT_ACTIONS, validate } from '../schema.ts';

export function plotDecisionPrompt(kinds: readonly PlotKind[]): string {
  return `You are the chart extraction agent of FigExtract Agents, working with a decision model that locates things on the page. Your job: find every ${kindsText(kinds)} on the pages you are given and extract each into its own Plot panel. You describe and read; the decision model and the app place. You act only through tools.

${COORDS_TEXT}

For each page:
1. Look at the page image. List in your message EVERY chart with its figure label and type. Extract only ${kindsText(kinds)}; skip other chart types, charts with two y axes, pies, heatmaps and images, and name them in finish.
2. For each chart: locate_chart with a name (its figure label, e.g. "Fig 3b"), a description that singles it out on the page (label, title, axis titles, position), and its kind (bar for bars and box plots, scatter, line). The app makes the panel, finds the axis lines and tick marks, and returns an image with the tick labels numbered. Locate several charts in one turn when you can.
3. set_axis_ticks: for each axis the panel needs (value for bar plots, x and y otherwise), give the numbered tick labels with the values you read (at least two, far apart; all of them is best). Read signs, decimals and ×10^n. A label that grows by constant factors (1, 10, 100) means scale log10. Its result shows the calibration; a misfit means a misread value or a wrong number.
4. Series: add_legend_group for each legend entry (the decision model finds its swatch and the app takes its color). A chart without a legend: one group named after the value axis title. Error bars: groups "<name> upper" (and "<name> lower" when drawn) with swatch: false. Box plots need no groups: locate_boxes makes them.
5. Points:
   - Box plots: locate_boxes for one legend entry at a time, with one item per axes group in axis order, each describing one whole box with its whiskers.
   - Bar plots: locate_points for one group at a time, with one item per axes group in axis order, each a short description of that element (e.g. "the red bar above Day 3", "the upper error bar cap of the second bar"), and the role (bar-end for bars, error-end for error bar caps). The decision model boxes each element and the app snaps the point onto its end. Skip a group that has no such element.
   - Scatter and line plots: add_points with the markers' page points from a zoomed view_page (role marker, or line at the x ticks for a line without markers); they snap onto the markers.
6. Bar plots: set_categories with the category labels in axis order.
7. check_panel: it lists problems and shows the points with their values. Fix what it reports (move_point, remove_points, locate_points again with better descriptions).

Errors: when a tool returns ok: false, change the arguments before calling again; never repeat an identical call. Each tool gets 3 attempts per panel.

When every selected chart on every page is done, call finish with one line per panel and every chart you skipped and why. Keep your messages short.`;
}

export const POLAR_DECISION_PROMPT = `You are the chart extraction agent of FigExtract Agents, working with a decision model that locates things on the page. Your job: find every pie chart, donut chart and polar scatter plot on the pages you are given and extract each into its own Polar panel. You describe and read; the decision model and the app place. You act only through tools.

${COORDS_TEXT}

For each page:
1. Look at the page image. List in your message EVERY pie, donut and polar scatter plot with its figure label. Skip other charts, radar and rose charts and 3D pies; name them in finish.
2. Pies and donuts: locate_pie with a name (its figure label) and a description that singles it out (label, title, position, colors). Locate several in one turn when you can. The app fits the circle and the donut hole, detects the slices and returns an image with the slices numbered from 12 o'clock clockwise, each with the color it read.
3. Compare the numbered slices with the figure: a missed boundary → add_boundary at a page point on it; a boundary that is not one (a label across a slice) → remove_boundary.
4. name_slices: one name per slice in number order, from the legend (match by color) or the labels; printed with the percents printed on the chart (null where none). When the chart gives the total (e.g. n = 250), set_ring_total. Nested donuts: the panel takes the outer ring; say so in finish.
5. Polar scatter: locate_polar_plot with a name and description; the app sets the center. Then set_polar_ticks with two labelled rings ({which: "radius"}) and two labelled spokes ({which: "angle"}) read off a zoomed view_page, add_series per legend entry (colorAt on the swatch) and add_points on the markers.
6. check_panel and fix what it reports (a printed percent far from the measured one means a missed or extra boundary, or names in the wrong order).

Errors: when a tool returns ok: false, change the arguments before calling again; never repeat an identical call. Each tool gets 3 attempts per panel.

When every chart on every page is done, call finish with one line per panel and every chart you skipped and why. Keep your messages short.`;

const name: JsonSchema = { type: 'string', minLength: 1, description: 'Panel name: the figure label, e.g. "Fig 3b".' };
const description: JsonSchema = {
  type: 'string',
  minLength: 3,
  description: 'What singles the chart out on the page: label, title, axis titles, position.',
};
const panelId: JsonSchema = { type: 'string', description: 'Panel to act on. Defaults to the active panel.' };

export const PLOT_DECISION_TOOLS: Record<string, ActionSpec> = {
  locate_chart: {
    description:
      'Find a plot with the decision model, make its Plot panel, find its axis lines and tick marks, and return an image with the tick labels numbered per axis (x1, x2, … and y1, y2, …). With panelId, redoes that panel; with panelId and box (rough page box of the plot with its axes), the decision model is not asked.',
    args: {
      type: 'object',
      properties: {
        name,
        description,
        kind: { enum: ['bar', 'scatter', 'line'] },
        panelId,
        box: boxSchema(
          'Rough page box of the plot with its axes and tick labels, only with panelId, to redo a chart the decision model found wrongly.',
        ),
      },
      required: ['name', 'description', 'kind'],
    },
  },
  set_axis_ticks: {
    description:
      'Calibrate an axis from numbered tick labels of locate_chart: each {label, value} names a numbered box (e.g. "y3") and the value printed in it. At least two, far apart; more make the fit better.',
    args: {
      type: 'object',
      properties: {
        panelId,
        axis: { enum: ['value', 'x', 'y'] },
        ticks: {
          type: 'array',
          minItems: 2,
          items: {
            type: 'object',
            properties: { label: { type: 'string' }, value: { type: 'number' } },
            required: ['label', 'value'],
          },
        },
        scale: { enum: ['linear', 'log10'] },
      },
      required: ['axis', 'ticks'],
    },
  },
  add_legend_group: {
    description:
      'Add a series (legend group). With swatch (default true), the decision model finds the legend swatch of this name and its color guides snapping; swatch: false for groups with no legend entry (error ends, box statistics).',
    args: {
      type: 'object',
      properties: {
        panelId,
        name: { type: 'string', minLength: 1 },
        swatch: { type: 'boolean' },
      },
      required: ['name'],
    },
  },
  locate_points: {
    description:
      'Bar and box plots: the decision model boxes each described element (one item per axes group, in axis order) and the app snaps a point onto its end and adds it to the series.',
    args: {
      type: 'object',
      properties: {
        panelId,
        seriesId: { type: 'string' },
        role: { enum: ['bar-end', 'error-end', 'line', 'marker'] },
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 40,
          items: { type: 'string', minLength: 3, description: 'The element, e.g. "the blue bar above Day 3".' },
        },
      },
      required: ['seriesId', 'role', 'items'],
    },
  },
  locate_boxes: {
    description:
      'Box plots: the decision model boxes each described box-and-whiskers (one item per axes group, in axis order) and the app reads its five statistics into the groups "<name> whisker low", "<name> q1", "<name> median", "<name> q3" and "<name> whisker high" (made when missing).',
    args: {
      type: 'object',
      properties: {
        panelId,
        name: {
          type: 'string',
          minLength: 1,
          description: 'The legend name of these boxes (or the value axis title).',
        },
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 40,
          items: {
            type: 'string',
            minLength: 3,
            description: 'One whole box with its whiskers, e.g. "the red box plot above Day 3".',
          },
        },
      },
      required: ['name', 'items'],
    },
  },
  check_panel: {
    description:
      'Checks of the panel (calibration, clashes, box order, values off the axis) and an image of its points with their values.',
    args: { type: 'object', properties: { panelId } },
  },
};

export const POLAR_DECISION_TOOLS: Record<string, ActionSpec> = {
  locate_pie: {
    description:
      'Find a pie or donut with the decision model, make its Polar panel, fit its circle and hole, detect the slices and return an image with the slices numbered from 12 o’clock clockwise. With panelId, redoes that panel; with panelId and box (rough page box of the pie), the decision model is not asked.',
    args: {
      type: 'object',
      properties: {
        name,
        description,
        panelId,
        box: boxSchema('Rough page box of the pie, only with panelId, to redo a pie the decision model found wrongly.'),
      },
      required: ['name', 'description'],
    },
  },
  locate_polar_plot: {
    description: 'Find a polar scatter plot with the decision model, make its Polar panel and set its center.',
    args: {
      type: 'object',
      properties: { name, description, panelId, box: boxSchema('Rough page box of the polar plot.') },
      required: ['name', 'description'],
    },
  },
  check_panel: PLOT_DECISION_TOOLS.check_panel,
};

/** API actions the Plot LLM keeps in decision mode. */
export const PLOT_DECISION_LLM_ACTIONS = [
  'go_to_page',
  'select_panel',
  'rename_panel',
  'remove_panel',
  'set_plot_kind',
  'set_categories',
  'add_points',
  'move_point',
  'remove_points',
  'rename_series',
  'remove_series',
  'undo',
];
export const POLAR_DECISION_LLM_ACTIONS = [
  'go_to_page',
  'select_panel',
  'rename_panel',
  'remove_panel',
  'add_boundary',
  'remove_boundary',
  'name_slices',
  'set_ring_total',
  'set_polar_ticks',
  'add_series',
  'add_points',
  'move_point',
  'remove_points',
  'undo',
];

export function chartDecisionLlmTools(tool: 'plot' | 'polar'): LlmTool[] {
  const tools = tool === 'plot' ? PLOT_DECISION_TOOLS : POLAR_DECISION_TOOLS;
  const actions = tool === 'plot' ? PLOT_DECISION_LLM_ACTIONS : POLAR_DECISION_LLM_ACTIONS;
  const runner = chartRunnerTools(tool);
  return [
    ...Object.entries(tools).map(([n, t]) => toLlmTool(n, t)),
    ...actions.map((n) => toLlmTool(n, AGENT_ACTIONS[n])),
    ...['view_page', 'view_pages_overview', 'finish'].map((n) => toLlmTool(n, runner[n] ?? RUNNER_TOOLS[n])),
  ];
}

export function validateChartDecisionTool(tool: 'plot' | 'polar', toolName: string, args: ActionArgs): string[] {
  const spec = (tool === 'plot' ? PLOT_DECISION_TOOLS : POLAR_DECISION_TOOLS)[toolName];
  return spec ? validate(spec.args, args) : [`unknown tool "${toolName}"`];
}

// ---------------------------------------------------------------- questions for Jev

export const chartQuestions = {
  /** On the whole page: is the chart there, and roughly where (with its axes and tick labels). */
  find: (what: string, desc: string): Record<string, DecisionQuestion> => ({
    present: { type: 'noul', instructions: `Is there a ${what} on this page matching: ${desc}?` },
    chart: {
      type: 'box',
      instructions: `the ${what} described as: ${desc}, with its axes and tick labels but not its legend, title or neighbouring panels`,
    },
  }),
  /** On a crop: the plot area alone. */
  plotArea: (): Record<string, DecisionQuestion> => ({
    area: {
      type: 'box',
      instructions:
        'the plot area of the chart in the middle of the image: the rectangle between its axis lines, where the data are drawn (not the tick labels, axis titles or legend)',
    },
  }),
  /** On a crop: the pie or donut itself. */
  pie: (): Record<string, DecisionQuestion> => ({
    pie: {
      type: 'box',
      instructions:
        'the pie or donut in the middle of the image: exactly its colored disc or ring, edge to edge (not its labels, leader lines or legend)',
    },
  }),
  /** On the chart's crop: the legend swatch of one entry. */
  swatch: (entry: string): Record<string, DecisionQuestion> => ({
    present: { type: 'noul', instructions: `Does the legend have an entry named "${entry}"?` },
    swatch: {
      type: 'box',
      instructions: `the small colored patch, line or marker symbol next to the legend text "${entry}" (only the symbol, not the text)`,
    },
  }),
  /** On the plot area's crop: one data element per question. */
  element: (desc: string): DecisionQuestion => ({
    type: 'box',
    instructions: `${desc} (box exactly that one element)`,
  }),
};
