// The chart tools' data (modules/plot/, modules/polar/): axes, series and the placed or detected elements of a
// chart, plus the results computed from them. Geometry is stored in page pixels and values are derived through
// the axes, so computeResult reads no pixels. The Plot tool's points are all placed by the user; the Polar
// tool's elements are detected ('auto') or placed ('user'), and re-detection replaces only 'auto' ones.

import type { Box, Point, Rgb } from './image.ts';

/** Which side of the plot area an axis runs along. */
export type AxisSide = 'bottom' | 'top' | 'left' | 'right';

/** Scales of a chart axis. */
export type ChartAxisScale = 'linear' | 'log10';

/** A gap in a broken axis, as positions across the plot area (0..1 along the axis, t0 < t1). */
export interface AxisBreak {
  id: string;
  t0: number;
  t1: number;
}

/** A tick on an axis edge; only its position along the axis counts. value is NaN until typed. */
export interface AxisTick {
  id: string;
  x: number;
  y: number;
  value: number;
}

/** One axis of a plot area (Map tool). */
export interface ChartAxis {
  side: AxisSide;
  scale: ChartAxisScale;
  ticks: AxisTick[];
  breaks: AxisBreak[];
}

/** Who made an element: detection ('auto', replaced on re-detection) or the user or agent ('user', kept). */
export type Origin = 'auto' | 'user';

export type MarkerShape =
  | 'circle'
  | 'square'
  | 'diamond'
  | 'triangle-up'
  | 'triangle-down'
  | 'cross'
  | 'plus'
  | 'other';

export type LineStyle = 'solid' | 'dashed' | 'dotted';

/**
 * A series: one color (and marker or line style) in the chart. `ignored` holds the anchors of auto elements the
 * user deleted, so re-detection does not bring them back.
 */
export interface Series {
  id: string;
  name: string;
  rgb: Rgb;
  marker: MarkerShape | null;
  hollow: boolean;
  line: LineStyle | null;
  ignored: Point[];
}

/**
 * Ends of an error bar, as page coordinates along its axis (y for a vertical bar), or null when absent.
 * `assumed` marks an end mirrored from the other one (hidden inside a filled bar).
 */
export interface ErrEnds {
  lo: number | null;
  hi: number | null;
  assumed?: boolean;
}

export interface ChartPoint {
  id: string;
  seriesId: string;
  x: number;
  y: number;
  /** The category the point sits in (dots on bars, strip plots), else null. */
  categoryId: string | null;
  err: { x: ErrEnds; y: ErrEnds };
  src: Origin;
}

/** A traced line of a series, simplified to a polyline in page pixels. */
export interface ChartLine {
  id: string;
  seriesId: string;
  path: Point[];
  src: Origin;
}

/** Plot types: 'bar' (bar and box plots: one value axis, categories from the points' positions), scatter, line. */
export type PlotKind = 'bar' | 'scatter' | 'line';
export type Orientation = 'vertical' | 'horizontal';

/**
 * An axis of the Plot tool: two calibration points, or every tick the agent read (page points with the values
 * they mark; NaN until typed), and a scale. Values are read along the page direction the two points lie apart in (x when they are further
 * apart across than down), so a bar's value is its page y on a vertical value axis wherever it is clicked.
 */
export interface PlotAxis {
  points: AxisTick[];
  scale: ChartAxisScale;
}

/** A data series of the Plot tool: a name and the color its points are drawn in (null: from the palette). */
export interface PlotSeries {
  id: string;
  name: string;
  rgb: Rgb | null;
}

/** A point the user placed: a bar top, an error bar end, a dot, a box line, a scatter or line point. */
export interface PlotPoint {
  id: string;
  seriesId: string;
  x: number;
  y: number;
}

/** Plot tool data of a panel. */
export interface PlotSettings {
  kind: PlotKind;
  /** The value axis of a bar or box plot. */
  value: PlotAxis;
  /** The axes of a scatter or line plot. */
  x: PlotAxis;
  y: PlotAxis;
  series: PlotSeries[];
  points: PlotPoint[];
  /** Names of the bar plot's categories in axis order ('' or missing: "Axes group n"). */
  categoryNames: string[];
  /** How many categories the points form; null: found from the gaps between them. */
  categoryCount: number | null;
}

export type PolarKind = 'pie' | 'polar-scatter' | 'polar-line' | 'radar' | 'rose';

/** A ring of a pie (r0 = 0) or donut, in page pixels from the center; names are its slices' in angle order. */
export interface Ring {
  id: string;
  r0: number;
  r1: number;
  /** What the whole ring stands for, so a slice's value is its share × total; null for shares only. */
  total: number | null;
}

/** A pie or donut slice between page angles a0 and a1 (radians, y down, a0 < a1, a1 − a0 ≤ 2π). */
export interface Slice {
  id: string;
  ringId: string;
  a0: number;
  a1: number;
  rgb: Rgb;
  name: string;
  printed: number | null;
  src: Origin;
}

/** A spoke of a radar chart or an angular bin of a rose: its page angle (radians) and name. */
export interface Spoke {
  id: string;
  angle: number;
  name: string;
}

/** A tick on the polar angle axis: a page point whose angle around the center carries `value`. */
export interface AngleTick {
  id: string;
  x: number;
  y: number;
  value: number;
}

/** A radar vertex: a series' distance from the center along a spoke (page pixels). */
export interface RadarVertex {
  id: string;
  seriesId: string;
  spokeId: string;
  r: number;
  src: Origin;
}

/** A rose wedge: a series' wedge on a spoke's bin, from r0 to r1 (page pixels; stacked roses have r0 > 0). */
export interface RoseWedge {
  id: string;
  seriesId: string;
  spokeId: string;
  r0: number;
  r1: number;
  src: Origin;
}

/** Polar tool data of a panel. */
export interface PolarSettings {
  kind: PolarKind;
  center: Point | null;
  /** Radius of the outer circle (pie edge or plot frame), page pixels; 0 until known. */
  radius: number;
  /** Radial axis: ticks are page points whose distance from the center carries `value`. */
  radial: { scale: 'linear' | 'log10'; ticks: AxisTick[] };
  angleTicks: AngleTick[];
  /** Without angle ticks: the page angle of value 0 (radians) and the direction values grow. */
  zero: number;
  clockwise: boolean;
  angleUnit: 'deg' | 'rad';
  spokes: Spoke[];
  rings: Ring[];
  slices: Slice[];
  series: Series[];
  points: ChartPoint[];
  lines: ChartLine[];
  radar: RadarVertex[];
  rose: RoseWedge[];
  exclude: Box[];
}

// ---------------------------------------------------------------- results

/** A point's values: its category and value (bar plots), or its x and y (scatter, line); null uncalibrated. */
export interface PlotPointValue {
  id: string;
  seriesId: string;
  /** Index into PlotResult.categories (bar plots), else null. */
  category: number | null;
  value: number | null;
  x: number | null;
  y: number | null;
}

/** A category of a bar plot: its name and middle along the category axis (page x or y). */
export interface PlotCategory {
  name: string;
  at: number;
}

/** The Plot tool's result. Points come by category, series and position (bar), or by series (scatter, line). */
export interface PlotResult {
  error?: never;
  tool: 'plot';
  kind: PlotKind;
  /** Bar plots: which way the bars stand, from the value axis' points. */
  orientation: Orientation | null;
  categories: PlotCategory[];
  points: PlotPointValue[];
  /** Axis problems that leave values null (a hint, not an error). */
  axisProblems: string[];
  /** Bar plots: legend groups (series) with more than one point in an axes group (category); each holds one. */
  clashes: PlotClash[];
}

/** A series with `count` points in one category of a bar plot, where it should have one. */
export interface PlotClash {
  seriesId: string;
  category: number;
  count: number;
}

export interface PolarSliceValue {
  id: string;
  ringId: string;
  name: string;
  /** Share of the ring, 0–100. */
  percent: number;
  /** The slice's angle in the panel's unit (deg or rad). */
  sweep: number;
  /** percent × the ring's total / 100, or null when the ring has no total. */
  value: number | null;
  rgb: Rgb;
  printed: number | null;
}

export interface PolarPointValue {
  id: string;
  seriesId: string;
  /** The spoke (radar vertex, rose wedge) the value belongs to, else null. */
  spokeId: string | null;
  /** Angle in the panel's unit, null without an angle calibration. */
  theta: number | null;
  r: number | null;
}

/** The Polar tool's result. Radar vertices and rose wedges come as points (theta = the spoke's angle). */
export interface PolarResult {
  error?: never;
  tool: 'polar';
  kind: PolarKind;
  slices: PolarSliceValue[];
  points: PolarPointValue[];
  axisProblems: string[];
}
