// Agent API, Plot and Polar actions: binds CHART_ACTIONS (agent/chart-schema.ts) to the live workspace. Each edit
// goes through plot-edit.ts / polar-edit.ts, the same functions the tools' clicks use, inside ws.commit. Points
// the agent gives are snapped onto the chart here (axis ticks, data points, the pie's circle) unless the call
// says snap: false or the Agent card's Snap points is off (`snapOn`).

import { snapToAxisTick } from '@/core/imaging/chart/axis-lines.ts';
import { snapChartPoint } from '@/core/imaging/chart/snap-point.ts';
import { angleDiff } from '@/core/imaging/polar/angles.ts';
import { sampleRgb } from '@/core/imaging/polar/circle.ts';
import {
  addPoint,
  addSeries,
  movePoint,
  removePoints,
  removeSeries,
  renameSeries,
  setAxisPoints,
  setCategoryCount,
  setCategoryNames,
  setPlotKind,
} from '@/modules/plot/plot-edit.ts';
import { axesOf, axisDir, axisValue, categoriesOf, mostPerSeries } from '@/modules/plot/plot-model.ts';
import {
  addPolarPoint,
  addPolarSeries,
  addSliceBoundary,
  angleOf,
  detectSlices,
  fitPieCircle,
  nameSlices,
  removePolarPoints,
  removePolarSeries,
  removeSliceBoundary,
  setCircle,
  setPolarTicks,
  setRingTotal,
} from '@/modules/polar/polar-edit.ts';
import { boundariesOf, orderedSlices, polarCoords, setPolarKind } from '@/modules/polar/polar-model.ts';
import { polarResult } from '@/modules/polar/polar-result.ts';
import type {
  ActionArgsMap,
  ChartActionArgsMap,
  ChartPointRole,
  Panel,
  PixelImage,
  Point,
  PolarResult,
  Rgb,
  Workspace,
} from '@/shared/types/index.ts';
import { checkChart } from './chart-check.ts';
import { round, roundValue } from './round.ts';

type ChartHandlers = { [K in keyof ChartActionArgsMap]: (args: ActionArgsMap[K]) => unknown };

export interface ChartApiDeps {
  ws: Workspace;
  takePanel: (id?: string) => Promise<Panel>;
  imageOf: (panel: Panel) => PixelImage;
  /** Whether snapping is on by default (Settings: agent.snap). */
  snapOn: () => boolean;
}

const pt = (p: Point) => ({ x: round(p.x, 2), y: round(p.y, 2) });
const DEG = Math.PI / 180;

/** How far a rough point may be from what it snaps to: about 1% of the page's larger side, 12–60 px. */
export function snapReach(img: PixelImage): number {
  return Math.min(60, Math.max(12, 0.01 * Math.max(img.width, img.height)));
}

/**
 * The color of a legend swatch or mark around `p`: the median of the pixels within `r` that are clearly colored
 * or dark (page and anti-aliased edges left out), else the pixel itself.
 */
export function swatchColor(img: PixelImage, p: Point, r: number): Rgb {
  const page = sampleRgb(img, p.x + 3 * r, p.y + 3 * r);
  const picked: Rgb[] = [];
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      const c = sampleRgb(img, p.x + dx, p.y + dy);
      const far = Math.abs(c[0] - page[0]) + Math.abs(c[1] - page[1]) + Math.abs(c[2] - page[2]);
      if (far > 60) picked.push(c);
    }
  if (picked.length < 3) return sampleRgb(img, p.x, p.y).map(Math.round) as Rgb;
  const med = (ch: number) => {
    const v = picked.map((c) => c[ch]).sort((a, b) => a - b);
    return Math.round(v[v.length >> 1]);
  };
  return [med(0), med(1), med(2)];
}

export function createChartHandlers({ ws, takePanel, imageOf, snapOn }: ChartApiDeps): ChartHandlers {
  async function plotPanel(id?: string) {
    const panel = await takePanel(id);
    if (panel.tool !== 'plot') throw new Error('Not a Plot panel; use add_panel {tool: "plot"} or select_panel.');
    return panel;
  }
  async function polarPanel(id?: string) {
    const panel = await takePanel(id);
    if (panel.tool !== 'polar') throw new Error('Not a Polar panel; use add_panel {tool: "polar"} or select_panel.');
    return panel;
  }
  async function chartPanel(id?: string) {
    const panel = await takePanel(id);
    if (panel.tool !== 'plot' && panel.tool !== 'polar') throw new Error('Not a Plot or Polar panel.');
    return panel;
  }
  const seriesOf = (panel: Panel, id: string) => {
    const list = panel.tool === 'plot' ? panel.plot.series : panel.polar.series;
    const s = list.find((x) => x.id === id);
    if (!s)
      throw new Error(`No series "${id}". Series: ${list.map((x) => `${x.id} "${x.name}"`).join(', ') || 'none'}.`);
    return s;
  };

  // The role a point gets by default, and the page direction its value is read along.
  const defaultRole = (panel: Panel): ChartPointRole =>
    panel.tool === 'plot' && panel.plot.kind === 'bar' ? 'bar-end' : 'marker';
  const valueDir = (panel: Panel): 'x' | 'y' =>
    panel.tool === 'plot' && panel.plot.kind === 'bar' ? (axisDir(panel.plot.value) ?? 'y') : 'y';

  // A rough point snapped onto the chart (or as given), with how far it moved.
  function snapPoint(panel: Panel, p: Point, rgb: Rgb | null, role: ChartPointRole, snap: boolean) {
    if (!snap) return { at: p, moved: 0, snapped: false, why: 'as given' };
    const img = imageOf(panel);
    const hit = snapChartPoint(img, p, { rgb, role, valueDir: valueDir(panel), reach: snapReach(img) });
    return hit
      ? { at: hit.point, moved: round(hit.moved, 2), snapped: true, why: hit.why }
      : { at: p, moved: 0, snapped: false, why: `nothing to snap to within ${round(snapReach(img), 0)} px` };
  }

  // A point's values as the result reads them, so the agent sees at once what it placed.
  function pointValues(panel: Panel, p: Point) {
    if (panel.tool === 'plot') {
      const plot = panel.plot;
      if (plot.kind === 'bar') {
        const V = axisValue(plot, 'value');
        return { value: V ? roundValue(V(p)) : null };
      }
      const X = axisValue(plot, 'x');
      const Y = axisValue(plot, 'y');
      return { x: X ? roundValue(X(p)) : null, y: Y ? roundValue(Y(p)) : null };
    }
    const c = polarCoords(panel.polar, p);
    return c ? { theta: round(c.theta, 4), r: roundValue(c.r) } : { theta: null, r: null };
  }

  const piePercents = (panel: Panel) => {
    const res = polarResult(panel);
    if (res.error) return [];
    return (res as PolarResult).slices.map((s, i) => ({
      index: i + 1,
      name: s.name,
      percent: round(s.percent, 3),
      color: s.rgb.map(Math.round),
      printed: s.printed,
    }));
  };

  return {
    set_plot_kind: async ({ panelId, kind }) => {
      await plotPanel(panelId);
      ws.commit((p) => setPlotKind(p.plot, kind));
      return { axes: axesOf(ws.activePanel().plot) };
    },

    set_plot_axis: async ({ panelId, axis, ticks, scale, snap = snapOn() }) => {
      const panel = await plotPanel(panelId);
      if (!axesOf(panel.plot).includes(axis))
        throw new Error(
          `A ${panel.plot.kind} plot has no ${axis} axis (it has ${axesOf(panel.plot).join(', ')}). Use set_plot_kind first.`,
        );
      const img = imageOf(panel);
      const reach = snapReach(img);
      const placed = ticks.map((t) => {
        const at = snap ? snapToAxisTick(img, t.at, reach, reach) : null;
        return {
          at: at ?? t.at,
          value: t.value,
          moved: at ? round(Math.hypot(at.x - t.at.x, at.y - t.at.y), 2) : null,
        };
      });
      ws.commit((p) => setAxisPoints(p.plot, axis, placed, scale));
      const missed = snap ? placed.filter((t) => t.moved === null).length : 0;
      return {
        ticks: placed.map((t) => ({ at: pt(t.at), value: t.value, snappedBy: t.moved })),
        note: missed
          ? `${missed} tick(s) found no tick mark within ${round(reach, 0)} px and stay as given: check them on the calibration overlay.`
          : snap
            ? 'Both ticks snapped onto tick marks.'
            : 'Placed as given.',
      };
    },

    set_categories: async ({ panelId, names, count }) => {
      await plotPanel(panelId);
      ws.commit((p) => {
        if (names) setCategoryNames(p.plot, names);
        if (count !== undefined) setCategoryCount(p.plot, count);
        // More names than any series has bars (one bar per color: each group its own category): that many
        // categories, or the groups' bars would share one.
        else if (names && names.length > mostPerSeries(p.plot)) setCategoryCount(p.plot, names.length);
      });
      const plot = ws.activePanel().plot;
      return { categories: plot.kind === 'bar' ? categoriesOf(plot).categories.map((c) => c.name) : [] };
    },

    add_series: async ({ panelId, name, color, colorAt }) => {
      const panel = await chartPanel(panelId);
      const rgb = color ?? (colorAt ? swatchColor(imageOf(panel), colorAt, 4) : null);
      let id = '';
      ws.commit((p) => {
        id = p.tool === 'plot' ? addSeries(p.plot, { name, rgb }).id : addPolarSeries(p.polar, { name, rgb }).id;
      });
      return { seriesId: id, color: rgb };
    },

    rename_series: async ({ panelId, seriesId, name }) => {
      const panel = await chartPanel(panelId);
      seriesOf(panel, seriesId);
      ws.commit((p) => {
        if (p.tool === 'plot') renameSeries(p.plot, seriesId, name);
        else p.polar.series.find((s) => s.id === seriesId)!.name = name;
      });
      return null;
    },

    remove_series: async ({ panelId, seriesId }) => {
      const panel = await chartPanel(panelId);
      seriesOf(panel, seriesId);
      ws.commit((p) => (p.tool === 'plot' ? removeSeries(p.plot, seriesId) : removePolarSeries(p.polar, seriesId)));
      return null;
    },

    add_points: async ({ panelId, seriesId, points, role, snap = snapOn() }) => {
      const panel = await chartPanel(panelId);
      const s = seriesOf(panel, seriesId);
      const r = role ?? defaultRole(panel);
      const snapped = points.map((p) => snapPoint(panel, p, s.rgb, r, snap));
      const tol = snapReach(imageOf(panel)) / 2;
      const out: { pointId: string; at: Point; moved: boolean }[] = [];
      ws.commit((p) => {
        for (const q of snapped) {
          if (p.tool === 'plot') {
            const { id, moved } = addPoint(p.plot, seriesId, q.at, tol);
            out.push({ pointId: id, at: q.at, moved });
          } else out.push({ pointId: addPolarPoint(p.polar, seriesId, q.at), at: q.at, moved: false });
        }
      });
      const after = ws.activePanel();
      const unsnapped = snapped.filter((q) => snap && !q.snapped).length;
      const replaced = out.filter((o) => o.moved).length;
      return {
        points: out.map((o, i) => ({
          pointId: o.pointId,
          at: pt(o.at),
          snappedBy: snapped[i].snapped ? snapped[i].moved : null,
          ...pointValues(after, o.at),
        })),
        note: [
          unsnapped && `${unsnapped} point(s) found nothing to snap to and stay as given.`,
          replaced &&
            `${replaced} point(s) landed on an axes group the series already had and moved that point instead (one point per group and series).`,
        ]
          .filter(Boolean)
          .join(' '),
      };
    },

    move_point: async ({ panelId, pointId, at, role, snap = snapOn() }) => {
      const panel = await chartPanel(panelId);
      const list = panel.tool === 'plot' ? panel.plot.points : panel.polar.points;
      const q = list.find((x) => x.id === pointId);
      if (!q) throw new Error(`No point "${pointId}".`);
      const s = seriesOf(panel, q.seriesId);
      const placed = snapPoint(panel, at, s.rgb, role ?? defaultRole(panel), snap);
      ws.commit((p) => {
        if (p.tool === 'plot') movePoint(p.plot, pointId, placed.at);
        else Object.assign(p.polar.points.find((x) => x.id === pointId)!, { x: placed.at.x, y: placed.at.y });
      });
      return {
        at: pt(placed.at),
        snappedBy: placed.snapped ? placed.moved : null,
        ...pointValues(ws.activePanel(), placed.at),
      };
    },

    remove_points: async ({ panelId, pointIds }) => {
      await chartPanel(panelId);
      let n = 0;
      ws.commit((p) => {
        n = p.tool === 'plot' ? removePoints(p.plot, pointIds) : removePolarPoints(p.polar, pointIds);
      });
      return { removed: n };
    },

    check_chart: async ({ panelId }) => checkChart(await chartPanel(panelId)),

    set_polar_kind: async ({ panelId, kind }) => {
      await polarPanel(panelId);
      ws.commit((p) => setPolarKind(p.polar, kind));
      return null;
    },

    set_polar_center: async ({ panelId, at, edge, snap = snapOn() }) => {
      const panel = await polarPanel(panelId);
      const pie = panel.polar.kind === 'pie';
      const img = imageOf(panel);
      let fit = pie ? fitPieCircle(img, at, { edge, exact: !snap }) : null;
      if (pie && !fit) {
        if (!edge && snap)
          throw new Error(
            'No clean circle around that point: give edge (a page point on the outer edge) too, or snap: false.',
          );
        fit = {
          center: at,
          r: edge ? Math.hypot(edge.x - at.x, edge.y - at.y) : panel.polar.radius,
          rIn: 0,
          how: 'clicks',
        };
      }
      const r = fit ? fit.r : edge ? Math.hypot(edge.x - at.x, edge.y - at.y) : panel.polar.radius;
      ws.commit((p) => setCircle(p.polar, fit ? fit.center : at, r, fit ? fit.rIn : 0));
      const q = ws.activePanel().polar;
      return {
        center: pt(q.center!),
        radius: round(q.radius, 2),
        hole: round(q.rings[0]?.r0 ?? 0, 2),
        how: fit?.how ?? 'as given',
        note:
          fit?.how === 'clicks' && snap
            ? 'No circle passes through the edge point; set from the points. Check it on the calibration overlay.'
            : undefined,
      };
    },

    set_polar_circle: async ({ panelId, center, radius, hole = 0 }) => {
      await polarPanel(panelId);
      if (hole >= radius) throw new Error('The hole must be smaller than the radius.');
      ws.commit((p) => setCircle(p.polar, center, radius, hole));
      return null;
    },

    detect_slices: async ({ panelId }) => {
      const panel = await polarPanel(panelId);
      if (panel.polar.kind !== 'pie') throw new Error('detect_slices is for pie panels.');
      if (!panel.polar.center || !panel.polar.rings[0]) throw new Error('Set the center first (set_polar_center).');
      let n = 0;
      ws.commit((p) => {
        n = detectSlices(imageOf(panel), p.polar);
      });
      if (!n) throw new Error('No slices found: check the center and radius on the calibration overlay.');
      return { slices: piePercents(ws.activePanel()) };
    },

    add_boundary: async ({ panelId, at }) => {
      const panel = await polarPanel(panelId);
      const c = panel.polar.center;
      if (!c || !panel.polar.rings[0]) throw new Error('Set the center first (set_polar_center).');
      let added = false;
      ws.commit((p) => {
        added = addSliceBoundary(imageOf(panel), p.polar, angleOf(c, at));
      });
      if (!added) throw new Error('A boundary is already there.');
      return { slices: piePercents(ws.activePanel()) };
    },

    remove_boundary: async ({ panelId, at }) => {
      const panel = await polarPanel(panelId);
      const c = panel.polar.center;
      if (!c) throw new Error('Set the center first (set_polar_center).');
      const a = angleOf(c, at);
      const near = boundariesOf(panel.polar.slices)
        .map((b) => ({ b, d: Math.abs(angleDiff(a, b)) }))
        .sort((x, y) => x.d - y.d)[0];
      if (!near || near.d > 3 * DEG) throw new Error('No boundary within 3° of that point.');
      ws.commit((p) => removeSliceBoundary(imageOf(panel), p.polar, near.b));
      return { slices: piePercents(ws.activePanel()) };
    },

    name_slices: async ({ panelId, names, printed }) => {
      const panel = await polarPanel(panelId);
      const ordered = orderedSlices(panel.polar).map((o) => o.slice.id);
      if (names.length !== ordered.length)
        throw new Error(
          `There are ${ordered.length} slices but ${names.length} names; add or remove boundaries first, or give null for slices you cannot name.`,
        );
      ws.commit((p) => nameSlices(p.polar, ordered, names, printed));
      return { slices: piePercents(ws.activePanel()) };
    },

    set_ring_total: async ({ panelId, total }) => {
      await polarPanel(panelId);
      ws.commit((p) => setRingTotal(p.polar, total ?? null));
      return null;
    },

    set_polar_ticks: async ({ panelId, which, ticks, scale, unit }) => {
      const panel = await polarPanel(panelId);
      if (!panel.polar.center) throw new Error('Set the center first (set_polar_center).');
      ws.commit((p) => {
        setPolarTicks(p.polar, which === 'radius' ? 'radial' : 'angle', ticks);
        if (scale) p.polar.radial.scale = scale;
        if (unit) p.polar.angleUnit = unit;
      });
      return null;
    },
  };
}
