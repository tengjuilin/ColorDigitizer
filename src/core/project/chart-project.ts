// The chart tools' part of the project model (pure): defaults for panel.plot and panel.polar, their project.json
// form, reading it back (untrusted, checked field by field), rescaling with the page resolution, and whether a
// panel holds any chart work. Ids are written to the file because elements refer to series, categories, rings
// and spokes by id; reading gives every object a fresh id (and remaps the references), so ids from a file never
// clash with ids made later in the session. Plot points refer to their series by id the same way.

import type {
  AngleTick,
  AxisBreak,
  AxisSide,
  AxisTick,
  ChartAxis,
  ChartAxisScale,
  ChartLine,
  ChartPoint,
  ErrEnds,
  LineStyle,
  MarkerShape,
  Origin,
  PlotAxis,
  PlotKind,
  PlotPoint,
  PlotSettings,
  PolarKind,
  PolarSettings,
  RadarVertex,
  Rgb,
  Ring,
  RoseWedge,
  Series,
  Slice,
  Spoke,
} from '@/shared/types/index.ts';

// Untrusted JSON read field by field.
// biome-ignore lint/suspicious/noExplicitAny: parsed project.json
type Raw = any;

let nextChartId = 1;
/** A fresh id with a prefix: s series, e element, k tick, b break, g ring, w spoke, a angle tick. */
export const newChartId = (prefix: string) => `${prefix}${nextChartId++}`;

export const PLOT_KINDS: PlotKind[] = ['bar', 'scatter', 'line'];
export const POLAR_KINDS: PolarKind[] = ['pie', 'polar-scatter', 'polar-line', 'radar', 'rose'];
export const AXIS_SIDES: AxisSide[] = ['bottom', 'top', 'left', 'right'];
export const CHART_AXIS_SCALES: ChartAxisScale[] = ['linear', 'log10'];
export const MARKER_SHAPES: MarkerShape[] = [
  'circle',
  'square',
  'diamond',
  'triangle-up',
  'triangle-down',
  'cross',
  'plus',
  'other',
];
export const LINE_STYLES: LineStyle[] = ['solid', 'dashed', 'dotted'];

export function createChartAxis(side: AxisSide, scale: ChartAxisScale = 'linear'): ChartAxis {
  return { side, scale, ticks: [], breaks: [] };
}

export function createPlotAxis(): PlotAxis {
  return { points: [], scale: 'linear' };
}

export function createPlotSettings(): PlotSettings {
  return {
    kind: 'bar',
    value: createPlotAxis(),
    x: createPlotAxis(),
    y: createPlotAxis(),
    series: [],
    points: [],
    categoryNames: [],
    categoryCount: null,
  };
}

// Pies start at 12 o'clock and go clockwise (most plotting programs), until angle ticks say otherwise.
export function createPolarSettings(): PolarSettings {
  return {
    kind: 'pie',
    center: null,
    radius: 0,
    radial: { scale: 'linear', ticks: [] },
    angleTicks: [],
    zero: -Math.PI / 2,
    clockwise: true,
    angleUnit: 'deg',
    spokes: [],
    rings: [],
    slices: [],
    series: [],
    points: [],
    lines: [],
    radar: [],
    rose: [],
    exclude: [],
  };
}

export function createAxisTickAt(p: { x: number; y: number }, value = NaN): AxisTick {
  return { id: newChartId('k'), x: p.x, y: p.y, value };
}

/** Whether a panel holds chart work of its tool (workspace/panels.ts isEmptyPanel, unsaved-work tests). */
export function plotHasWork(p: PlotSettings) {
  return p.value.points.length + p.x.points.length + p.y.points.length + p.series.length + p.points.length > 0;
}

export function polarHasWork(p: PolarSettings) {
  return (
    !!p.center ||
    p.radial.ticks.length + p.angleTicks.length > 0 ||
    p.spokes.length + p.rings.length + p.slices.length + p.series.length > 0
  );
}

// ---------------------------------------------------------------- project.json

// Plain JSON copies: the settings hold only numbers, strings, booleans, arrays and plain objects. NaN tick
// values are written as null.
const nanToNull = (v: number) => (Number.isFinite(v) ? v : null);
const ticksOut = (ticks: { id: string; x: number; y: number; value: number }[]) =>
  ticks.map((k) => ({ id: k.id, x: k.x, y: k.y, value: nanToNull(k.value) }));

export function serializeChartAxis(a: ChartAxis) {
  return { ...a, ticks: ticksOut(a.ticks), breaks: a.breaks.map((b) => ({ ...b })) };
}

const plotAxisOut = (a: PlotAxis) => ({ scale: a.scale, points: ticksOut(a.points) });

export function serializePlot(p: PlotSettings) {
  return {
    ...structuredClone(p),
    value: plotAxisOut(p.value),
    x: plotAxisOut(p.x),
    y: plotAxisOut(p.y),
  };
}

export function serializePolar(p: PolarSettings) {
  return {
    ...structuredClone(p),
    radial: { scale: p.radial.scale, ticks: ticksOut(p.radial.ticks) },
    angleTicks: ticksOut(p.angleTicks),
  };
}

function fail(msg: string): never {
  throw new Error(`Invalid project file: ${msg}`);
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const numOr = (v: unknown, def: number) => (num(v) ? v : def);
const numOrNull = (v: unknown) => (num(v) ? v : null);
const str = (v: unknown, def = '') => (typeof v === 'string' ? v : def);
const oneOf = <T>(v: unknown, list: readonly T[], def: T): T => (list.includes(v as T) ? (v as T) : def);
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? v : []);
const point = (v: Raw, where: string) => {
  if (!v || !num(v.x) || !num(v.y)) fail(`bad point in ${where}`);
  return { x: v.x as number, y: v.y as number };
};
const rgb = (v: Raw): Rgb =>
  Array.isArray(v) && v.length === 3 && v.every((c) => num(c))
    ? (v.map((c: number) => Math.min(255, Math.max(0, Math.round(c)))) as Rgb)
    : [0, 0, 0];
const src = (v: unknown): Origin => (v === 'user' ? 'user' : 'auto');
const box = (v: Raw, where: string) => {
  if (!v || ![v.x0, v.y0, v.x1, v.y1].every(num)) fail(`bad box in ${where}`);
  return { x0: v.x0 as number, y0: v.y0 as number, x1: v.x1 as number, y1: v.y1 as number };
};
const errEnds = (v: Raw): ErrEnds => ({
  lo: numOrNull(v?.lo),
  hi: numOrNull(v?.hi),
  ...(v?.assumed ? { assumed: true } : {}),
});

// Fresh ids for one kind of object, remembering old → new for the references to it.
function idMap(prefix: string) {
  const map = new Map<string, string>();
  return {
    fresh(old: unknown) {
      const id = newChartId(prefix);
      if (typeof old === 'string') map.set(old, id);
      return id;
    },
    ref(old: unknown): string | null {
      return typeof old === 'string' ? (map.get(old) ?? null) : null;
    },
  };
}

function readTicks(v: unknown, where: string): AxisTick[] {
  return arr(v).map((k) => ({
    ...point(k, where),
    id: newChartId('k'),
    value: k?.value === null || k?.value === undefined ? NaN : Number(k.value),
  }));
}

/** An axis from untrusted JSON. */
export function readChartAxis(v: Raw, side: AxisSide, where: string): ChartAxis {
  const out = createChartAxis(oneOf(v?.side, AXIS_SIDES, side), oneOf(v?.scale, CHART_AXIS_SCALES, 'linear'));
  out.ticks = readTicks(v?.ticks, `${where} ticks`);
  out.breaks = arr(v?.breaks)
    .filter((b) => num(b?.t0) && num(b?.t1) && b.t0 < b.t1)
    .map((b): AxisBreak => ({ id: newChartId('b'), t0: b.t0, t1: b.t1 }));
  return out;
}

function readSeries(v: unknown, ids: ReturnType<typeof idMap>, where: string): Series[] {
  return arr(v).map((s, i) => ({
    id: ids.fresh(s?.id),
    name: str(s?.name, `Series ${i + 1}`),
    rgb: rgb(s?.rgb),
    marker: s?.marker === null ? null : oneOf(s?.marker, MARKER_SHAPES, 'other'),
    hollow: !!s?.hollow,
    line: s?.line === null ? null : oneOf(s?.line, LINE_STYLES, 'solid'),
    ignored: arr(s?.ignored).map((q) => point(q, `${where} series ${i + 1}`)),
  }));
}

// An element whose series no longer exists is dropped rather than failing the whole file.
function readPoints(v: unknown, series: ReturnType<typeof idMap>, cats: ReturnType<typeof idMap>, where: string) {
  return arr(v).flatMap((e): ChartPoint[] => {
    const seriesId = series.ref(e?.seriesId);
    if (!seriesId) return [];
    const p = point(e, where);
    return [
      {
        id: newChartId('e'),
        seriesId,
        ...p,
        categoryId: cats.ref(e?.categoryId),
        err: { x: errEnds(e?.err?.x), y: errEnds(e?.err?.y) },
        src: src(e?.src),
      },
    ];
  });
}

function readLines(v: unknown, series: ReturnType<typeof idMap>, where: string): ChartLine[] {
  return arr(v).flatMap((e) => {
    const seriesId = series.ref(e?.seriesId);
    if (!seriesId) return [];
    return [{ id: newChartId('e'), seriesId, path: arr(e?.path).map((q) => point(q, where)), src: src(e?.src) }];
  });
}

// Two points placed by hand, or every tick the agent read: a misread one shows only against the others. A point
// without a value yet is kept as one of two; beyond that it calibrates nothing and is left out.
function readPlotAxis(v: Raw, where: string): PlotAxis {
  const points = readTicks(v?.points, `${where} points`);
  const valued = points.filter((k) => num(k.value));
  return {
    scale: oneOf(v?.scale, CHART_AXIS_SCALES, 'linear'),
    points: valued.length >= 2 ? valued : points.slice(0, 2),
  };
}

export function readPlot(raw: Raw, where: string): PlotSettings {
  const out = createPlotSettings();
  if (!raw || typeof raw !== 'object') return out;
  out.kind = oneOf(raw.kind, PLOT_KINDS, 'bar');
  out.value = readPlotAxis(raw.value, `${where} value axis`);
  out.x = readPlotAxis(raw.x, `${where} x axis`);
  out.y = readPlotAxis(raw.y, `${where} y axis`);
  const series = idMap('s');
  out.series = arr(raw.series).map((s, i) => ({
    id: series.fresh(s?.id),
    name: str(s?.name, `Series ${i + 1}`),
    rgb: s?.rgb === null || s?.rgb === undefined ? null : rgb(s.rgb),
  }));
  out.points = arr(raw.points).flatMap((e): PlotPoint[] => {
    const seriesId = series.ref(e?.seriesId);
    return seriesId ? [{ id: newChartId('e'), seriesId, ...point(e, `${where} point`) }] : [];
  });
  out.categoryNames = arr(raw.categoryNames).map((n) => str(n));
  out.categoryCount = num(raw.categoryCount) && raw.categoryCount >= 1 ? Math.round(raw.categoryCount) : null;
  return out;
}

export function readPolar(raw: Raw, where: string): PolarSettings {
  const out = createPolarSettings();
  if (!raw || typeof raw !== 'object') return out;
  out.kind = oneOf(raw.kind, POLAR_KINDS, 'pie');
  out.center = raw.center ? point(raw.center, `${where} center`) : null;
  out.radius = Math.max(0, numOr(raw.radius, 0));
  out.radial = {
    scale: raw.radial?.scale === 'log10' ? 'log10' : 'linear',
    ticks: readTicks(raw.radial?.ticks, `${where} radial ticks`),
  };
  out.angleTicks = readTicks(raw.angleTicks, `${where} angle ticks`).map(
    (k): AngleTick => ({ ...k, id: newChartId('a') }),
  );
  out.zero = numOr(raw.zero, out.zero);
  out.clockwise = raw.clockwise !== false;
  out.angleUnit = raw.angleUnit === 'rad' ? 'rad' : 'deg';
  const spokes = idMap('w');
  out.spokes = arr(raw.spokes)
    .filter((w) => num(w?.angle))
    .map((w, i): Spoke => ({ id: spokes.fresh(w.id), angle: w.angle, name: str(w.name, `S${i + 1}`) }));
  const rings = idMap('g');
  out.rings = arr(raw.rings)
    .filter((g) => num(g?.r0) && num(g?.r1))
    .map((g): Ring => ({ id: rings.fresh(g.id), r0: g.r0, r1: g.r1, total: numOrNull(g.total) }));
  out.slices = arr(raw.slices).flatMap((e, i): Slice[] => {
    const ringId = rings.ref(e?.ringId);
    if (!ringId || !num(e.a0) || !num(e.a1)) return [];
    return [
      {
        id: newChartId('e'),
        ringId,
        a0: e.a0,
        a1: e.a1,
        rgb: rgb(e.rgb),
        name: str(e.name, `Slice ${i + 1}`),
        printed: numOrNull(e.printed),
        src: src(e.src),
      },
    ];
  });
  const series = idMap('s');
  out.series = readSeries(raw.series, series, where);
  out.points = readPoints(raw.points, series, idMap('c'), `${where} point`);
  out.lines = readLines(raw.lines, series, `${where} line`);
  out.radar = arr(raw.radar).flatMap((e): RadarVertex[] => {
    const seriesId = series.ref(e?.seriesId);
    const spokeId = spokes.ref(e?.spokeId);
    return seriesId && spokeId && num(e.r) ? [{ id: newChartId('e'), seriesId, spokeId, r: e.r, src: src(e.src) }] : [];
  });
  out.rose = arr(raw.rose).flatMap((e): RoseWedge[] => {
    const seriesId = series.ref(e?.seriesId);
    const spokeId = spokes.ref(e?.spokeId);
    return seriesId && spokeId && num(e.r0) && num(e.r1)
      ? [{ id: newChartId('e'), seriesId, spokeId, r0: e.r0, r1: e.r1, src: src(e.src) }]
      : [];
  });
  out.exclude = arr(raw.exclude).map((b) => box(b, `${where} exclude`));
  return out;
}

// ---------------------------------------------------------------- resolution

// Scale every page coordinate by `f` (PDF re-rendered at another resolution). Positions across the plot area
// (break t0/t1), angles and values stay.
export function rescalePlot(p: PlotSettings, f: number) {
  const s = <T extends { x: number; y: number }>(q: T): T => ({ ...q, x: q.x * f, y: q.y * f });
  for (const a of [p.value, p.x, p.y]) a.points = a.points.map(s);
  p.points = p.points.map(s);
}

export function rescalePolar(p: PolarSettings, f: number) {
  const s = <T extends { x: number; y: number }>(q: T): T => ({ ...q, x: q.x * f, y: q.y * f });
  if (p.center) p.center = s(p.center);
  p.radius *= f;
  p.radial.ticks = p.radial.ticks.map(s);
  p.angleTicks = p.angleTicks.map(s);
  p.rings = p.rings.map((g) => ({ ...g, r0: g.r0 * f, r1: g.r1 * f }));
  for (const ser of p.series) ser.ignored = ser.ignored.map(s);
  p.points = p.points.map(s);
  p.lines = p.lines.map((l) => ({ ...l, path: l.path.map(s) }));
  p.radar = p.radar.map((v) => ({ ...v, r: v.r * f }));
  p.rose = p.rose.map((v) => ({ ...v, r0: v.r0 * f, r1: v.r1 * f }));
  p.exclude = p.exclude.map((b) => ({ x0: b.x0 * f, y0: b.y0 * f, x1: b.x1 * f, y1: b.y1 * f }));
}
