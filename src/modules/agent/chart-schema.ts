// The Plot and Polar tools' actions in the agent catalogue (pure): JSON Schemas of their arguments and the checks
// JSON Schema cannot express. schema.ts merges them into ACTIONS; agent/chart-api.ts binds them to the workspace.
//
// Coordinates are page pixels of the panel's page image. Points the agent gives are rough: with `snap` (the
// default) they move onto the chart (axis points onto tick marks, data points onto bar ends, markers, error-bar
// ends or the line, the pie center onto its circle) and the result says how far.

import type { ActionArgs, ActionSpec, ChartActionArgsMap, JsonSchema } from '@/shared/types/index.ts';

const point = (description: string): JsonSchema => ({
  type: 'object',
  description,
  properties: { x: { type: 'number' }, y: { type: 'number' } },
  required: ['x', 'y'],
});
const panelId: JsonSchema = {
  type: 'string',
  description: 'Panel to act on. Defaults to the active panel.',
};
const snap: JsonSchema = {
  type: 'boolean',
  description: 'Move the given points onto the chart (default true). false places them exactly as given.',
};
const tick = (what: string): JsonSchema => ({
  type: 'object',
  properties: { at: point(`Page point of ${what}.`), value: { type: 'number', description: 'The printed value.' } },
  required: ['at', 'value'],
});
// Every label of a log axis with labelled minors over ten decades. Only a guard against a runaway list: the fit takes
// any number of ticks.
const MAX_AXIS_TICKS = 100;
const role: JsonSchema = {
  enum: ['bar-end', 'marker', 'error-end', 'line'],
  description:
    'What the points mark, for snapping: bar-end (the value end of a bar, a box line, a median), marker (a dot or symbol), error-end (the cap of an error bar or whisker), line (a point on a line without markers). Default: bar-end on bar plots, marker otherwise.',
};

export const CHART_ACTIONS = {
  set_plot_kind: {
    description:
      'Plot panels: the plot type. bar (bars, grouped bars, box plots: one value axis), scatter or line (x and y axes).',
    mutates: true,
    args: {
      type: 'object',
      properties: { panelId, kind: { enum: ['bar', 'scatter', 'line'] } },
      required: ['kind'],
    },
  },
  set_plot_axis: {
    description:
      'Plot panels: calibrate an axis with two labelled ticks far apart (value axis for bar plots, x and y for scatter and line). Each tick is the page point where the tick mark meets the axis line, with its printed value; snapped to the nearest tick mark.',
    mutates: true,
    args: {
      type: 'object',
      properties: {
        panelId,
        axis: { enum: ['value', 'x', 'y'] },
        ticks: { type: 'array', items: tick('the tick mark on the axis line'), minItems: 2, maxItems: MAX_AXIS_TICKS },
        scale: { enum: ['linear', 'log10'], description: 'Default: unchanged (linear for a new panel).' },
        snap,
      },
      required: ['axis', 'ticks'],
    },
  },
  set_categories: {
    description:
      'Plot panels (bar): names of the axes groups (categories) in axis order (left to right, or top to bottom), and optionally their count when it differs from the longest series.',
    mutates: true,
    args: {
      type: 'object',
      properties: {
        panelId,
        names: { type: 'array', items: { type: 'string' } },
        count: { type: 'integer', minimum: 1, maximum: 500 },
      },
    },
  },
  add_series: {
    description:
      'Plot and Polar panels: add a series (a legend group: one legend entry, or one statistic such as "SD upper"). Its color comes from colorAt (a page point on its legend swatch or a mark: the median of the colored pixels around it) or color; it guides snapping.',
    mutates: true,
    args: {
      type: 'object',
      properties: {
        panelId,
        name: { type: 'string', minLength: 1 },
        color: {
          type: 'array',
          items: { type: 'integer', minimum: 0, maximum: 255 },
          minItems: 3,
          maxItems: 3,
          description: 'RGB, 0–255.',
        },
        colorAt: point('A page point on the legend swatch or a mark of this series.'),
      },
      required: ['name'],
    },
  },
  rename_series: {
    description: 'Plot and Polar panels: rename a series.',
    mutates: true,
    args: {
      type: 'object',
      properties: { panelId, seriesId: { type: 'string' }, name: { type: 'string', minLength: 1 } },
      required: ['seriesId', 'name'],
    },
  },
  remove_series: {
    description: 'Plot and Polar panels: delete a series and its points.',
    mutates: true,
    args: { type: 'object', properties: { panelId, seriesId: { type: 'string' } }, required: ['seriesId'] },
  },
  add_points: {
    description:
      'Plot and Polar panels: add points to a series. Bar plots: one point per axes group and series (a point on a group the series has already moves that point). Points are snapped (see role) unless snap is false.',
    mutates: true,
    args: {
      type: 'object',
      properties: {
        panelId,
        seriesId: { type: 'string' },
        points: { type: 'array', items: point('Page point.'), minItems: 1, maxItems: 200 },
        role,
        snap,
      },
      required: ['seriesId', 'points'],
    },
  },
  move_point: {
    description: 'Plot and Polar panels: move a point (snapped unless snap is false).',
    mutates: true,
    args: {
      type: 'object',
      properties: { panelId, pointId: { type: 'string' }, at: point('New page point.'), role, snap },
      required: ['pointId', 'at'],
    },
  },
  remove_points: {
    description: 'Plot and Polar panels: delete points.',
    mutates: true,
    args: {
      type: 'object',
      properties: { panelId, pointIds: { type: 'array', items: { type: 'string' }, minItems: 1 } },
      required: ['pointIds'],
    },
  },
  check_chart: {
    description:
      'Plot and Polar panels: checks of the calibration and values (tick misfit, log axis values, box order, clashes, pie sums, printed percents). It cannot catch a misread tick label: compare the calibration overlay with the printed ticks.',
    args: { type: 'object', properties: { panelId } },
  },
  set_polar_kind: {
    description: 'Polar panels: the chart type. pie (pies and donuts) or polar-scatter.',
    mutates: true,
    args: {
      type: 'object',
      properties: { panelId, kind: { enum: ['pie', 'polar-scatter'] } },
      required: ['kind'],
    },
  },
  set_polar_center: {
    description:
      "Polar panels: the chart's center. On a pie it snaps onto the pie's circle (center, radius, donut hole) when the point is near the middle; give edge (a page point on the outer edge) as well for a reliable fit.",
    mutates: true,
    args: {
      type: 'object',
      properties: {
        panelId,
        at: point('Page point near the middle.'),
        edge: point('Page point on the outer edge of the pie or the plot circle.'),
        snap,
      },
      required: ['at'],
    },
  },
  set_polar_circle: {
    description: 'Polar panels: set the center, outer radius and donut hole exactly (page pixels).',
    mutates: true,
    args: {
      type: 'object',
      properties: {
        panelId,
        center: point('Center.'),
        radius: { type: 'number', exclusiveMinimum: 0 },
        hole: { type: 'number', minimum: 0, description: 'Radius of the donut hole; 0 for a pie.' },
      },
      required: ['center', 'radius'],
    },
  },
  detect_slices: {
    description:
      'Polar panels (pie): find the slices of the ring from its colors. Replaces all slices; returns them from 12 o’clock clockwise with their percents.',
    mutates: true,
    args: { type: 'object', properties: { panelId } },
  },
  add_boundary: {
    description: 'Polar panels (pie): split the slice at the angle of a page point (a point on a missed boundary).',
    mutates: true,
    args: { type: 'object', properties: { panelId, at: point('Page point on the boundary.') }, required: ['at'] },
  },
  remove_boundary: {
    description:
      'Polar panels (pie): merge the two slices at the boundary nearest the angle of a page point (within 3°).',
    mutates: true,
    args: { type: 'object', properties: { panelId, at: point('Page point on the boundary.') }, required: ['at'] },
  },
  name_slices: {
    description:
      'Polar panels (pie): slice names (and the percents printed on the chart, if any) in result order: from 12 o’clock clockwise, as detect_slices lists them. null keeps a name or leaves a percent unknown.',
    mutates: true,
    args: {
      type: 'object',
      properties: {
        panelId,
        names: { type: 'array', items: {}, minItems: 1 },
        printed: { type: 'array', items: {} },
      },
      required: ['names'],
    },
  },
  set_ring_total: {
    description:
      'Polar panels (pie): what the whole ring stands for (e.g. n = 250), so slices also get values. Omit total to clear it.',
    mutates: true,
    args: { type: 'object', properties: { panelId, total: { type: 'number' } } },
  },
  set_polar_ticks: {
    description:
      'Polar panels (polar scatter): two radius ticks (page points whose distance from the center carries the value) or two angle ticks (page points on labelled spokes), with their printed values.',
    mutates: true,
    args: {
      type: 'object',
      properties: {
        panelId,
        which: { enum: ['radius', 'angle'] },
        ticks: { type: 'array', items: tick('the labelled tick'), minItems: 2, maxItems: 2 },
        scale: { enum: ['linear', 'log10'], description: 'Radius scale.' },
        unit: { enum: ['deg', 'rad'], description: 'Angle unit.' },
      },
      required: ['which', 'ticks'],
    },
  },
} satisfies Record<keyof ChartActionArgsMap, ActionSpec>;

const strOrNull = (v: unknown) => v === null || typeof v === 'string';
const numOrNull = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v));

export const CHART_EXTRA_CHECKS: Record<string, (a: ActionArgs) => string | null> = {
  add_series: (a) => (a.color && a.colorAt ? 'give color or colorAt, not both' : null),
  set_categories: (a) => (a.names || a.count !== undefined ? null : 'give names or count'),
  name_slices: (a) => {
    if (!(a.names as unknown[]).every(strOrNull)) return 'names must be strings or null';
    const p = a.printed as unknown[] | undefined;
    if (p && !p.every(numOrNull)) return 'printed must be numbers or null';
    if (p && p.length !== (a.names as unknown[]).length) return 'printed must have one entry per name';
    return null;
  },
  set_polar_ticks: (a) =>
    a.which === 'angle' && a.scale
      ? 'scale is for radius ticks'
      : a.which === 'radius' && a.unit
        ? 'unit is for angle ticks'
        : null,
};
