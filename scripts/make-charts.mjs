// Writes synthetic chart figures with known truth to src/testing/fixtures/charts/ (npm run fixtures).
// Each chart is drawn with real text on a canvas in headless Chrome (the installed one; CHROME_PATH to
// override), in the style of matplotlib and GraphPad Prism figures in biology papers. The data are
// generated first (seeded per chart, so a chart has the same values alone and on a composite page) and
// mapped through the axes, so the truth is exact. Each PNG (RGB, no alpha) gets a <name>.json with the
// geometry in page pixels and the data values; the schema is in fixtures/charts/README.md.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { chromium } from 'playwright-core';

const OUT = new URL('../src/testing/fixtures/charts/', import.meta.url);
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const SINGLE = [
  'bar-simple',
  'bar-grouped',
  'bar-stacked',
  'bar-horizontal',
  'bar-hollow',
  'bar-log',
  'box',
  'box-hollow',
  'scatter-3series',
  'scatter-shapes',
  'scatter-errorbars',
  'scatter-log',
  'scatter-axes-topright',
  'line-markers',
  'line-dense',
  'axis-break',
  'pie',
  'donut',
  'donut-nested',
  'pie-start-east-ccw',
  'radar',
  'rose',
  'polar-scatter',
];
const PAGES = {
  'page-1': ['bar-simple', 'scatter-3series', 'line-markers', 'pie'],
  'page-2': ['bar-grouped', 'box', 'scatter-log', 'donut'],
  'page-3': ['bar-log', 'bar-horizontal', 'line-dense', 'radar'],
  'page-4': ['bar-stacked', 'scatter-errorbars', 'rose', 'polar-scatter'],
};

// Runs in the page: installs window.renderJob(job) → { rgb (base64, 3 bytes per pixel), truth }.
// Self-contained (it is serialized into the page), so every helper lives inside.
function browserLib() {
  const FONT = 'Arial, Helvetica, sans-serif';
  const TAU = 2 * Math.PI;
  const DEG = Math.PI / 180;
  const BLACK = [0, 0, 0];
  const WHITE = [255, 255, 255];
  const GRID = [204, 204, 204];
  const TAB = {
    blue: [31, 119, 180],
    orange: [255, 127, 14],
    green: [44, 160, 44],
    red: [214, 39, 40],
    purple: [148, 103, 189],
  };
  const NPG = [
    [230, 75, 53],
    [77, 187, 213],
    [0, 160, 135],
    [60, 84, 136],
    [243, 155, 127],
    [132, 145, 180],
  ];
  const PRISM = { lw: 2, tick: 6, size: 14, title: 15 };
  const MPL = { lw: 1, tick: 5, size: 13, title: 14 };

  const r3 = (v) => Math.round(v * 1000) / 1000;
  const rv = (v) => Math.round(v * 1e6) / 1e6;
  const pt = (x, y) => ({ x: r3(x), y: r3(y) });
  const rbox = (b) => ({ x0: r3(b.x0), y0: r3(b.y0), x1: r3(b.x1), y1: r3(b.y1) });
  const css = (rgb, a = 1) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
  const range = (a, b, step) => Array.from({ length: Math.round((b - a) / step) + 1 }, (_, i) => rv(a + i * step));
  const num = (v) => String(v).replace('-', '−');
  // A line `lw` wide is sharp on whole pixels when its center sits on a pixel center (odd) or edge (even).
  const crisp = (v, lw) => (Math.round(lw) % 2 === 1 ? Math.floor(v) + 0.5 : Math.round(v));

  // Seeded random numbers: FNV-1a of the chart name into mulberry32.
  function seeded(name) {
    let h = 2166136261;
    for (const ch of name) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    let a = h >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const gauss = (rand) => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(TAU * rand());
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = (xs) => {
    const m = mean(xs);
    return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
  };
  // Linear-interpolation quantile (numpy's default).
  const quantile = (xs, q) => {
    const s = [...xs].sort((a, b) => a - b);
    const i = q * (s.length - 1);
    const k = Math.floor(i);
    return s[k] + (i - k) * (s[Math.min(k + 1, s.length - 1)] - s[k]);
  };
  // Random points in data space at least `gap` apart in axis-normalized units (same on any canvas size).
  function apart(n, gen, others, gap, norm) {
    const out = [];
    for (let i = 0; i < n; i++) {
      let p = gen();
      for (let k = 0; k < 200; k++) {
        const q = norm(p);
        if ([...others, ...out].every((o) => Math.hypot(norm(o).x - q.x, norm(o).y - q.y) >= gap)) break;
        p = gen();
      }
      out.push(p);
    }
    return out;
  }

  // ---- drawing primitives ----
  function line(ctx, pts, rgb, lw, dash = []) {
    ctx.save();
    ctx.strokeStyle = css(rgb);
    ctx.lineWidth = lw;
    ctx.setLineDash(dash);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    ctx.restore();
  }
  function rect(ctx, b, fill, edge, lw) {
    if (fill) {
      ctx.fillStyle = css(fill);
      ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    }
    if (edge) {
      ctx.strokeStyle = css(edge);
      ctx.lineWidth = lw;
      ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    }
  }
  function setFont(ctx, size, bold) {
    ctx.font = `${bold ? 'bold ' : ''}${size}px ${FONT}`;
  }
  // Draws text ("10^3" gets a raised exponent) and returns its page bounding box. `rotate` in degrees about (x, y).
  function text(ctx, str, x, y, o = {}) {
    const { align = 'left', baseline = 'alphabetic', size = 13, bold = false, rotate = 0, color = BLACK } = o;
    const [base, exp] = String(str).split('^');
    const parts = [{ s: base, size, dy: 0 }];
    if (exp !== undefined) parts.push({ s: exp, size: Math.round(size * 0.7), dy: -size * 0.42 });
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotate * DEG);
    ctx.textBaseline = baseline;
    ctx.textAlign = 'left';
    ctx.fillStyle = css(color);
    const widths = parts.map((p) => {
      setFont(ctx, p.size, bold);
      return ctx.measureText(p.s).width;
    });
    const total = widths.reduce((a, b) => a + b, 0);
    let cx = align === 'center' ? -total / 2 : align === 'right' ? -total : 0;
    const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    parts.forEach((p, i) => {
      setFont(ctx, p.size, bold);
      const m = ctx.measureText(p.s);
      ctx.fillText(p.s, cx, p.dy);
      b.x0 = Math.min(b.x0, cx - m.actualBoundingBoxLeft);
      b.x1 = Math.max(b.x1, cx + m.actualBoundingBoxRight);
      b.y0 = Math.min(b.y0, p.dy - m.actualBoundingBoxAscent);
      b.y1 = Math.max(b.y1, p.dy + m.actualBoundingBoxDescent);
      cx += widths[i];
    });
    ctx.restore();
    const c = Math.cos(rotate * DEG);
    const s = Math.sin(rotate * DEG);
    const xs = [];
    const ys = [];
    for (const [u, v] of [
      [b.x0, b.y0],
      [b.x1, b.y0],
      [b.x1, b.y1],
      [b.x0, b.y1],
    ]) {
      xs.push(x + u * c - v * s);
      ys.push(y + u * s + v * c);
    }
    return rbox({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
  }
  // Marker outlines as in src/testing/chart-paint.ts: size is the full width; triangles have their centroid on c.
  function markerPath(ctx, x, y, shape, size) {
    const r = size / 2;
    const poly = (degs) =>
      degs.forEach((d, i) => {
        const px = x + r * Math.cos(d * DEG);
        const py = y + r * Math.sin(d * DEG);
        i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      });
    ctx.beginPath();
    if (shape === 'circle') ctx.arc(x, y, r, 0, TAU);
    else if (shape === 'square') ctx.rect(x - r, y - r, size, size);
    else if (shape === 'diamond') poly([-90, 0, 90, 180]);
    else if (shape === 'triangle-up') poly([-90, 30, 150]);
    else if (shape === 'triangle-down') poly([90, 210, 330]);
    else if (shape === 'plus') {
      ctx.moveTo(x - r, y);
      ctx.lineTo(x + r, y);
      ctx.moveTo(x, y - r);
      ctx.lineTo(x, y + r);
      return;
    } else if (shape === 'cross') {
      ctx.moveTo(x - r, y - r);
      ctx.lineTo(x + r, y + r);
      ctx.moveTo(x - r, y + r);
      ctx.lineTo(x + r, y - r);
      return;
    }
    ctx.closePath();
  }
  function marker(ctx, x, y, shape, size, rgb, { hollow = false, lw = 1, edge = null } = {}) {
    markerPath(ctx, x, y, shape, size);
    ctx.lineWidth = lw;
    if (hollow || shape === 'plus' || shape === 'cross') {
      ctx.strokeStyle = css(rgb);
      ctx.stroke();
      return;
    }
    ctx.fillStyle = css(rgb);
    ctx.fill();
    if (edge) {
      ctx.strokeStyle = css(edge);
      ctx.stroke();
    }
  }
  // An error bar from page `lo` to `hi` along y (or x when horizontal) through c, with caps `cap` px long.
  function errBar(ctx, c, lo, hi, { cap = 8, lw = 1.5, rgb = BLACK, horizontal = false } = {}) {
    const P = (along, across) => (horizontal ? [along, across] : [across, along]);
    const at = horizontal ? c.y : c.x;
    ctx.lineCap = 'butt';
    line(ctx, [P(lo, at), P(hi, at)], rgb, lw);
    if (cap) for (const e of [lo, hi]) line(ctx, [P(e, at - cap / 2), P(e, at + cap / 2)], rgb, lw);
  }

  // ---- axes ----
  // A Cartesian axis: `map` takes a value (or category index) to the page coordinate along the axis.
  function axis(o) {
    const a = { minor: [], ...o };
    if (a.scale === 'category') a.map = (i) => a.centers[i];
    else {
      const f = a.scale === 'log10' ? Math.log10 : (v) => v;
      const segs = a.segments ?? [{ v0: a.v0, v1: a.v1, p0: a.p0, p1: a.p1 }];
      a.map = (v) => {
        for (const s of segs)
          if (v >= Math.min(s.v0, s.v1) - 1e-9 && v <= Math.max(s.v0, s.v1) + 1e-9)
            return s.p0 + ((f(v) - f(s.v0)) / (f(s.v1) - f(s.v0))) * (s.p1 - s.p0);
        return Number.NaN;
      };
    }
    return a;
  }
  // The plot area of a box with margins; edges on the axis lines' centers, sharp for width lw.
  const areaIn = (box, m, lw) => ({
    x0: crisp(box.x + m.l, lw),
    y0: crisp(box.y + m.t, lw),
    x1: crisp(box.x + box.w - m.r, lw),
    y1: crisp(box.y + box.h - m.b, lw),
  });
  const ticksOf = (values, fmt = num) => values.map((v) => ({ value: v, label: fmt(v) }));
  function linAxis(side, area, v0, v1, ticks, title, extra = {}) {
    const horiz = side === 'bottom' || side === 'top';
    return axis({
      side,
      scale: 'linear',
      v0,
      v1,
      p0: horiz ? area.x0 : area.y1,
      p1: horiz ? area.x1 : area.y0,
      at: { bottom: area.y1, top: area.y0, left: area.x0, right: area.x1 }[side],
      ticks,
      title,
      ...extra,
    });
  }
  function catAxis(side, names, area, title, extra = {}) {
    const horiz = side === 'bottom' || side === 'top';
    // Categories run left to right, or top to bottom on a vertical axis.
    const [p0, p1] = horiz ? [area.x0, area.x1] : [area.y0, area.y1];
    const step = (p1 - p0) / names.length;
    return axis({
      side,
      scale: 'category',
      p0,
      p1,
      at: { bottom: area.y1, top: area.y0, left: area.x0, right: area.x1 }[side],
      step,
      centers: names.map((_, i) => p0 + step * (i + 0.5)),
      ticks: names.map((n, i) => ({ value: i, label: n })),
      title,
      ...extra,
    });
  }
  // Draws an axis line (pieces around breaks, `//` marks at their ends), outward ticks, labels and the
  // title, and returns its truth.
  function drawAxis(ctx, a, st) {
    const horiz = a.side === 'bottom' || a.side === 'top';
    const out = a.side === 'bottom' || a.side === 'right' ? 1 : -1;
    const lw = st.lw;
    const P = (along, across) => (horiz ? [along, across] : [across, along]);
    const runs = (a.segments ?? [{ p0: a.p0, p1: a.p1 }]).map((s) => [Math.min(s.p0, s.p1), Math.max(s.p0, s.p1)]);
    const lo = Math.min(...runs.map((r) => r[0]));
    const hi = Math.max(...runs.map((r) => r[1]));
    ctx.lineCap = 'butt';
    for (const [r0, r1] of runs) {
      // Square ends at the outer ends (to meet the other axis), flat ends at a break.
      line(ctx, [P(r0 === lo ? r0 - lw / 2 : r0, a.at), P(r1 === hi ? r1 + lw / 2 : r1, a.at)], BLACK, lw);
      for (const e of [r0, r1])
        if (e !== lo && e !== hi) {
          const s = e === r0 ? -1 : 1;
          line(ctx, [P(e + 3 + s * 2, a.at - 7), P(e - 3 + s * 2, a.at + 7)], BLACK, lw);
        }
    }
    const tickAt = (p, len) => line(ctx, [P(p, a.at), P(p, a.at + out * (lw / 2 + len))], BLACK, lw);
    const off = a.at + out * (lw / 2 + st.tick + 4);
    const ticks = a.ticks.map((t) => {
      const p = a.map(t.value);
      tickAt(p, st.tick);
      const [lx, ly] = P(p, off);
      const box = horiz
        ? a.rotate
          ? text(ctx, t.label, lx, ly, { align: 'right', baseline: 'middle', size: st.size, rotate: a.rotate })
          : text(ctx, t.label, lx, ly, { align: 'center', baseline: out > 0 ? 'top' : 'bottom', size: st.size })
        : text(ctx, t.label, lx, ly, { align: out > 0 ? 'left' : 'right', baseline: 'middle', size: st.size });
      const [x, y] = P(p, a.at);
      return { pos: pt(x, y), value: t.value, label: t.label, box };
    });
    const minor = a.minor.map((v) => {
      const p = a.map(v);
      tickAt(p, st.tick / 2);
      const [x, y] = P(p, a.at);
      return { pos: pt(x, y), value: v };
    });
    let title = null;
    if (a.title) {
      const mid = (lo + hi) / 2;
      const far =
        out > 0
          ? Math.max(...ticks.map((t) => (horiz ? t.box.y1 : t.box.x1)))
          : Math.min(...ticks.map((t) => (horiz ? t.box.y0 : t.box.x0)));
      const pos = far + out * 8;
      const box = horiz
        ? text(ctx, a.title, mid, pos, { align: 'center', baseline: out > 0 ? 'top' : 'bottom', size: st.title })
        : text(ctx, a.title, pos, mid, {
            align: 'center',
            baseline: out > 0 ? 'top' : 'bottom',
            size: st.title,
            rotate: -90,
          });
      title = { text: a.title, box };
    }
    const truth = {
      side: a.side,
      scale: a.scale,
      ticks,
      line: { from: r3(lo), to: r3(hi), at: r3(a.at), width: lw },
      title,
    };
    if (minor.length) truth.minor = minor;
    if (a.segments) {
      truth.segments = a.segments.map((s) => ({ v0: s.v0, v1: s.v1, from: r3(s.p0), to: r3(s.p1) }));
      const sorted = [...runs].sort((p, q) => p[0] - q[0]);
      truth.breaks = sorted.slice(1).map((r, i) => ({ from: r3(sorted[i][1]), to: r3(r[0]) }));
    }
    return truth;
  }
  // matplotlib's top and right spines (no ticks).
  function spines(ctx, area, lw) {
    line(
      ctx,
      [
        [area.x0, area.y0],
        [area.x1, area.y0],
        [area.x1, area.y1],
      ],
      BLACK,
      lw,
    );
  }
  // A legend: rows of a swatch and a label at (x, y) top-left. entries: [{series, label, swatch(ctx, cx, cy)}].
  function legend(ctx, x, y, entries, st, { frame = false } = {}) {
    const row = st.size + 8;
    const pad = frame ? 6 : 0;
    setFont(ctx, st.size, false);
    const width = Math.max(...entries.map((e) => ctx.measureText(e.label).width)) + 34 + 2 * pad;
    const box = { x0: x, y0: y, x1: x + width, y1: y + entries.length * row + 2 * pad };
    if (frame) {
      rect(ctx, box, WHITE, null);
      rect(ctx, box, null, GRID, 1);
    }
    const out = entries.map((e, i) => {
      const cy = y + pad + row * (i + 0.5);
      const cx = x + pad + 12;
      e.swatch(ctx, cx, cy);
      const labelBox = text(ctx, e.label, cx + 18, cy, { baseline: 'middle', size: st.size });
      return { series: e.series, label: e.label, swatch: pt(cx, cy), box: labelBox };
    });
    return { box: rbox(box), entries: out };
  }
  const rectSwatch = (fill, edge) => (ctx, cx, cy) =>
    rect(ctx, { x0: cx - 6, y0: cy - 6, x1: cx + 6, y1: cy + 6 }, fill, edge, 1);
  const markerSwatch = (shape, rgb, o) => (ctx, cx, cy) => marker(ctx, cx, cy, shape, 8, rgb, o);
  const lineSwatch = (rgb, lw, dash, shape) => (ctx, cx, cy) => {
    line(
      ctx,
      [
        [cx - 11, cy],
        [cx + 11, cy],
      ],
      rgb,
      lw,
      dash,
    );
    if (shape) marker(ctx, cx, cy, shape, 8, rgb);
  };
  const series = (name, rgb, marker = null, hollow = false, line = null, extra = {}) => ({
    name,
    rgb,
    marker,
    hollow,
    line,
    ...extra,
  });

  // ---- bar charts ----
  // Bars: [{series, category, value, base, top, rect, err?, dots?}] in data; draws fill and edge.
  function barTruth(b, ax, ay, horizontal) {
    const t = {
      series: b.series,
      category: b.category,
      value: rv(b.value),
      base: rv(b.base),
      top: rv(b.top),
      rect: rbox(b.rect),
    };
    const map = horizontal ? ax.map : ay.map;
    if (b.err) {
      t.err = b.err.map(rv);
      t.errPage = b.err.map((v) => r3(map(v)));
      if (b.errDrawn) t.errDrawn = b.errDrawn;
    }
    if (b.dots) {
      t.dots = b.dots;
      t.dotsPage = b.dotsPage;
    }
    return t;
  }
  function vbarRect(ax, ay, cat, offset, w, base, top) {
    const c = ax.map(cat) + offset;
    return { x0: c - w / 2, x1: c + w / 2, y0: ay.map(top), y1: ay.map(base) };
  }
  // Dots spread evenly across ±spread/2 around a bar's center, in a shuffled order.
  function dotsOn(ctx, rand, values, c, spread, ay, shape, size, rgb, o) {
    const order = values.map((_, i) => i).sort(() => rand() - 0.5);
    return values.map((v, i) => {
      const x = c + (values.length > 1 ? (order[i] / (values.length - 1) - 0.5) * spread : 0);
      const y = ay.map(v);
      marker(ctx, x, y, shape, size, rgb, o);
      return pt(x, y);
    });
  }
  const catTruth = (ax, names) => names.map((name, i) => ({ name, center: r3(ax.map(i)) }));

  function barSimple(ctx, box, rand) {
    const st = PRISM;
    const cats = ['Ctrl', 'A', 'B', 'C', 'D'];
    const means = [22, 48, 63, 37, 81];
    const groups = cats.map((_, i) =>
      Array.from({ length: i % 2 ? 4 : 5 }, () => round(clamp(means[i] * (1 + 0.15 * gauss(rand)), 2, 98), 1)),
    );
    const area = areaIn(box, { l: 90, r: 30, t: 40, b: 62 }, st.lw);
    const ax = catAxis('bottom', cats, area, null);
    const ay = linAxis('left', area, 0, 100, ticksOf(range(0, 100, 20)), 'Expression (a.u.)');
    const w = ax.step * 0.6;
    const bars = groups.map((g, i) => {
      const m = mean(g);
      const s = sd(g);
      return { series: 0, category: i, value: m, base: 0, top: m, err: [m - s, m + s], dots: g };
    });
    for (const b of bars) {
      b.rect = vbarRect(ax, ay, b.category, 0, w, 0, b.top);
      rect(ctx, b.rect, [191, 191, 191], BLACK, 1.5);
    }
    for (const b of bars) errBar(ctx, { x: ax.map(b.category) }, ay.map(b.err[0]), ay.map(b.err[1]), { cap: w * 0.35 });
    for (const b of bars)
      b.dotsPage = dotsOn(ctx, rand, b.dots, ax.map(b.category), w * 0.55, ay, 'circle', 8, NPG[b.category], {
        edge: BLACK,
        lw: 0.75,
      });
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    return {
      kind: 'bar',
      orientation: 'vertical',
      stacked: false,
      plotArea: rbox(area),
      axes,
      categories: catTruth(ax, cats),
      series: [series('Series 1', [191, 191, 191], null, false, null, { edge: BLACK, dots: 'circle' })],
      bars: bars.map((b) => barTruth(b, ax, ay)),
    };
  }

  function barGrouped(ctx, box, rand) {
    const st = PRISM;
    const cats = ['Day 1', 'Day 3', 'Day 7', 'Day 14'];
    const names = ['PBS', 'LNP-A', 'LNP-B'];
    const colors = [[150, 150, 150], NPG[0], NPG[3]];
    const level = [
      [0.3, 0.35, 0.3, 0.32],
      [1.2, 2.6, 3.1, 1.8],
      [0.9, 1.7, 2.2, 2.9],
    ];
    const area = areaIn(box, { l: 90, r: 140, t: 40, b: 62 }, st.lw);
    const ax = catAxis('bottom', cats, area, null);
    const ay = linAxis('left', area, 0, 4, ticksOf(range(0, 4, 1)), 'Luminescence (×10⁶ RLU)');
    const w = (ax.step * 0.8) / 3;
    const bars = [];
    names.forEach((_, s) =>
      cats.forEach((_, c) => {
        const reps = Array.from({ length: 4 }, () => clamp(level[s][c] * (1 + 0.12 * gauss(rand)), 0.05, 3.6));
        const m = mean(reps);
        const e = sd(reps);
        bars.push({
          series: s,
          category: c,
          value: m,
          base: 0,
          top: m,
          err: [m - e, m + e],
          errDrawn: 'upper',
          rect: vbarRect(ax, ay, c, (s - 1) * w, w, 0, m),
        });
      }),
    );
    // Prism's "above" error bars: only the upper half shows; the lower half is hidden in the bar.
    for (const b of bars)
      errBar(ctx, { x: (b.rect.x0 + b.rect.x1) / 2 }, ay.map(b.top), ay.map(b.err[1]), { cap: w * 0.5 });
    for (const b of bars) rect(ctx, b.rect, colors[b.series], BLACK, 1.5);
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    const leg = legend(
      ctx,
      area.x1 + 20,
      area.y0 + 10,
      names.map((n, s) => ({ series: s, label: n, swatch: rectSwatch(colors[s], BLACK) })),
      st,
    );
    return {
      kind: 'bar',
      orientation: 'vertical',
      stacked: false,
      plotArea: rbox(area),
      axes,
      categories: catTruth(ax, cats),
      series: names.map((n, s) => series(n, colors[s], null, false, null, { edge: BLACK })),
      bars: bars.map((b) => barTruth(b, ax, ay)),
      legend: leg,
    };
  }

  function barStacked(ctx, box, rand) {
    const st = PRISM;
    const cats = ['WT', 'KO1', 'KO2', 'KO3', 'KO4'];
    const names = ['G1', 'S', 'G2/M'];
    const colors = [TAB.blue, TAB.orange, TAB.green];
    const area = areaIn(box, { l: 90, r: 130, t: 40, b: 62 }, st.lw);
    const ax = catAxis('bottom', cats, area, null);
    const ay = linAxis('left', area, 0, 150, ticksOf(range(0, 150, 50)), 'Cells (×10³)');
    const w = ax.step * 0.6;
    const bars = [];
    cats.forEach((_, c) => {
      let base = 0;
      names.forEach((_, s) => {
        const v = round(12 + 33 * rand(), 1);
        bars.push({
          series: s,
          category: c,
          value: v,
          base,
          top: base + v,
          rect: vbarRect(ax, ay, c, 0, w, base, base + v),
        });
        base += v;
      });
    });
    for (const b of bars) rect(ctx, b.rect, colors[b.series], BLACK, 1);
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    const leg = legend(
      ctx,
      area.x1 + 20,
      area.y0 + 10,
      names.map((n, s) => ({ series: s, label: n, swatch: rectSwatch(colors[s], BLACK) })).reverse(),
      st,
    );
    return {
      kind: 'bar',
      orientation: 'vertical',
      stacked: true,
      plotArea: rbox(area),
      axes,
      categories: catTruth(ax, cats),
      series: names.map((n, s) => series(n, colors[s], null, false, null, { edge: BLACK })),
      bars: bars.map((b) => barTruth(b, ax, ay)),
      legend: leg,
    };
  }

  function barHorizontal(ctx, box, rand) {
    const st = PRISM;
    const cats = ['IL-6', 'TNF-α', 'IFN-γ', 'IL-1β', 'IL-10', 'CXCL10'];
    const means = [38, 22, 12, 30, 8, 44];
    const fill = NPG[1];
    const area = areaIn(box, { l: 90, r: 40, t: 30, b: 62 }, st.lw);
    const ay = catAxis('left', cats, area, null);
    const ax = linAxis('bottom', area, 0, 50, ticksOf(range(0, 50, 10)), 'Concentration (pg/mL)');
    const h = ay.step * 0.6;
    const bars = cats.map((_, i) => {
      const reps = Array.from({ length: 5 }, () => clamp(means[i] * (1 + 0.12 * gauss(rand)), 1, 49));
      const m = mean(reps);
      const e = sd(reps);
      const c = ay.map(i);
      return {
        series: 0,
        category: i,
        value: m,
        base: 0,
        top: m,
        err: [m - e, m + e],
        rect: { x0: ax.map(0), x1: ax.map(m), y0: c - h / 2, y1: c + h / 2 },
      };
    });
    for (const b of bars) rect(ctx, b.rect, fill, BLACK, 1);
    for (const b of bars)
      errBar(ctx, { y: ay.map(b.category) }, ax.map(b.err[0]), ax.map(b.err[1]), { cap: h * 0.5, horizontal: true });
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    return {
      kind: 'bar',
      orientation: 'horizontal',
      stacked: false,
      plotArea: rbox(area),
      axes,
      categories: catTruth(ay, cats),
      series: [series('Series 1', fill, null, false, null, { edge: BLACK })],
      bars: bars.map((b) => barTruth(b, ax, ay, true)),
    };
  }

  function barHollow(ctx, box, rand) {
    const st = PRISM;
    const cats = ['Vehicle', 'Low dose', 'Mid dose', 'High dose'];
    const means = [4, 9, 16, 23];
    const groups = cats.map((_, i) =>
      Array.from({ length: 6 }, () => round(clamp(means[i] + 2.5 * gauss(rand), 0.5, 29), 1)),
    );
    const area = areaIn(box, { l: 90, r: 30, t: 40, b: 95 }, st.lw);
    const ax = catAxis('bottom', cats, area, null, { rotate: -45 });
    const ay = linAxis('left', area, 0, 30, ticksOf(range(0, 30, 5)), 'Weight change (%)');
    const w = ax.step * 0.55;
    const bars = groups.map((g, i) => {
      const m = mean(g);
      const sem = sd(g) / Math.sqrt(g.length);
      return { series: 0, category: i, value: m, base: 0, top: m, err: [m - sem, m + sem], dots: g };
    });
    for (const b of bars) {
      b.rect = vbarRect(ax, ay, b.category, 0, w, 0, b.top);
      rect(ctx, b.rect, WHITE, BLACK, 2);
    }
    for (const b of bars) b.dotsPage = dotsOn(ctx, rand, b.dots, ax.map(b.category), w * 0.6, ay, 'circle', 7, BLACK);
    for (const b of bars)
      errBar(ctx, { x: ax.map(b.category) }, ay.map(b.err[0]), ay.map(b.err[1]), { cap: w * 0.3, lw: 2 });
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    return {
      kind: 'bar',
      orientation: 'vertical',
      stacked: false,
      plotArea: rbox(area),
      axes,
      categories: catTruth(ax, cats),
      series: [series('Series 1', WHITE, null, true, null, { edge: BLACK, dots: 'circle' })],
      bars: bars.map((b) => barTruth(b, ax, ay)),
      errorLabel: 'SEM',
    };
  }

  function barLog(ctx, box, rand) {
    const st = PRISM;
    const cats = ['PBS', 'LNP 1', 'LNP 2', 'LNP 3', 'LNP 4'];
    const gms = [3, 45, 700, 2500, 160];
    const fill = [160, 196, 230];
    const groups = cats.map((_, i) =>
      Array.from({ length: 5 }, () => round(clamp(gms[i] * 10 ** (0.25 * gauss(rand)), 1.3, 9000), 2)),
    );
    const area = areaIn(box, { l: 90, r: 30, t: 40, b: 62 }, st.lw);
    const ax = catAxis('bottom', cats, area, null);
    const decades = [1, 10, 100, 1000, 10000];
    const ay = axis({
      side: 'left',
      scale: 'log10',
      v0: 1,
      v1: 10000,
      p0: area.y1,
      p1: area.y0,
      at: area.x0,
      ticks: ticksOf(decades, String),
      minor: decades.slice(0, -1).flatMap((d) => range(2, 9, 1).map((k) => k * d)),
      title: 'Luciferase (RLU)',
    });
    const w = ax.step * 0.6;
    const bars = groups.map((g, i) => {
      const logs = g.map(Math.log10);
      const gm = 10 ** mean(logs);
      const gsd = 10 ** sd(logs);
      return { series: 0, category: i, value: gm, base: 1, top: gm, err: [gm / gsd, gm * gsd], dots: g };
    });
    for (const b of bars) {
      b.rect = vbarRect(ax, ay, b.category, 0, w, 1, b.top);
      rect(ctx, b.rect, fill, BLACK, 1.5);
    }
    for (const b of bars) errBar(ctx, { x: ax.map(b.category) }, ay.map(b.err[0]), ay.map(b.err[1]), { cap: w * 0.35 });
    for (const b of bars) b.dotsPage = dotsOn(ctx, rand, b.dots, ax.map(b.category), w * 0.55, ay, 'circle', 6, BLACK);
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    return {
      kind: 'bar',
      orientation: 'vertical',
      stacked: false,
      plotArea: rbox(area),
      axes,
      categories: catTruth(ax, cats),
      series: [series('Series 1', fill, null, false, null, { edge: BLACK, dots: 'circle' })],
      bars: bars.map((b) => barTruth(b, ax, ay)),
      errorLabel: 'geometric SD',
    };
  }

  function axisBreak(ctx, box, rand) {
    const st = PRISM;
    const cats = ['A', 'B', 'C', 'D'];
    const values = [3 + rand(), 7 + rand(), 125 + 10 * rand(), 170 + 15 * rand()].map((v) => round(v, 2));
    const area = areaIn(box, { l: 90, r: 30, t: 40, b: 62 }, st.lw);
    const ax = catAxis('bottom', cats, area, null);
    const split = Math.round(area.y1 - 0.38 * (area.y1 - area.y0));
    const gap = 26;
    const ay = axis({
      side: 'left',
      scale: 'linear',
      v0: 0,
      v1: 200,
      p0: area.y1,
      p1: area.y0,
      at: area.x0,
      segments: [
        { v0: 0, v1: 10, p0: area.y1, p1: split },
        { v0: 100, v1: 200, p0: split - gap, p1: area.y0 },
      ],
      ticks: ticksOf([0, 5, 10, 100, 150, 200]),
      title: 'Titer (μg/mL)',
    });
    const w = ax.step * 0.6;
    const bars = values.map((v, i) => {
      const c = ax.map(i);
      const r = { x0: c - w / 2, x1: c + w / 2, y0: ay.map(v), y1: ay.map(0) };
      // A bar past the break is drawn in two pieces with the gap left white.
      const pieces =
        v > 10
          ? [
              { ...r, y0: split },
              { ...r, y0: ay.map(v), y1: split - gap },
            ]
          : [r];
      for (const p of pieces) rect(ctx, p, [110, 110, 110], BLACK, 1.5);
      return { series: 0, category: i, value: v, base: 0, top: v, rect: r, pieces: pieces.map(rbox) };
    });
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    return {
      kind: 'bar',
      orientation: 'vertical',
      stacked: false,
      plotArea: rbox(area),
      axes,
      categories: catTruth(ax, cats),
      series: [series('Series 1', [110, 110, 110], null, false, null, { edge: BLACK })],
      bars: bars.map((b) => ({ ...barTruth(b, ax, ay), pieces: b.pieces })),
    };
  }

  // ---- box plots ----
  function boxChart(ctx, box, rand, hollow) {
    const st = hollow ? MPL : PRISM;
    const cats = hollow ? ['0 h', '6 h', '24 h', '48 h', '72 h'] : ['Group 1', 'Group 2', 'Group 3', 'Group 4'];
    const mus = hollow ? [8, 14, 22, 17, 11] : [12, 18, 15, 26];
    const area = areaIn(box, { l: 90, r: 30, t: 40, b: 62 }, st.lw);
    const ax = catAxis('bottom', cats, area, null);
    const ay = linAxis('left', area, 0, 40, ticksOf(range(0, 40, 10)), hollow ? 'IL-6 (ng/mL)' : 'Body weight (g)');
    const w = ax.step * 0.5;
    const boxes = cats.map((_, i) => {
      const values = Array.from({ length: 20 }, () =>
        round(clamp(mus[i] + (2.5 + 0.1 * mus[i]) * gauss(rand), 1, 39), 2),
      );
      const q = [0, 0.25, 0.5, 0.75, 1].map((p) => quantile(values, p));
      const rgb = hollow ? WHITE : NPG[i];
      const c = ax.map(i);
      const y = q.map(ay.map);
      const lw = 1.5;
      line(
        ctx,
        [
          [c, y[0]],
          [c, y[1]],
        ],
        BLACK,
        lw,
      );
      line(
        ctx,
        [
          [c, y[3]],
          [c, y[4]],
        ],
        BLACK,
        lw,
      );
      for (const e of [y[0], y[4]])
        line(
          ctx,
          [
            [c - w / 4, e],
            [c + w / 4, e],
          ],
          BLACK,
          lw,
        );
      rect(ctx, { x0: c - w / 2, x1: c + w / 2, y0: y[3], y1: y[1] }, rgb, BLACK, lw);
      line(
        ctx,
        [
          [c - w / 2, y[2]],
          [c + w / 2, y[2]],
        ],
        BLACK,
        2,
      );
      const m = mean(values);
      marker(ctx, c, ay.map(m), 'plus', 10, BLACK, { lw: 1.5 });
      return {
        series: 0,
        category: i,
        q: q.map(rv),
        mean: rv(m),
        values,
        rgb,
        page: { center: r3(c), halfWidth: r3(w / 2), q: y.map(r3), mean: r3(ay.map(m)), capHalfWidth: r3(w / 4) },
      };
    });
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    return {
      kind: 'box',
      orientation: 'vertical',
      stacked: false,
      plotArea: rbox(area),
      axes,
      categories: catTruth(ax, cats),
      series: [series('Series 1', hollow ? WHITE : NPG[0], null, hollow, null, { edge: BLACK, meanMarker: 'plus' })],
      boxes,
    };
  }

  // ---- scatter and line ----
  function pointTruth(p, ax, ay) {
    const t = { series: p.series, x: rv(p.x), y: rv(p.y), page: pt(ax.map(p.x), ay.map(p.y)) };
    if (p.err) {
      t.err = {};
      t.errPage = {};
      if (p.err.x) {
        t.err.x = p.err.x.map(rv);
        t.errPage.x = p.err.x.map((v) => r3(ax.map(v)));
      }
      if (p.err.y) {
        t.err.y = p.err.y.map(rv);
        t.errPage.y = p.err.y.map((v) => r3(ay.map(v)));
      }
    }
    return t;
  }
  function linNorm(ax, ay) {
    const f = (a, v) =>
      a.scale === 'log10'
        ? (Math.log10(v) - Math.log10(a.v0)) / (Math.log10(a.v1) - Math.log10(a.v0))
        : (v - a.v0) / (a.v1 - a.v0);
    return (p) => ({ x: f(ax, p.x), y: f(ay, p.y) });
  }

  function scatter3(ctx, box, rand) {
    const st = MPL;
    const area = areaIn(box, { l: 80, r: 30, t: 30, b: 60 }, st.lw);
    const ax = linAxis('bottom', area, 0, 10, ticksOf(range(0, 10, 2)), 'Dose (mg/kg)');
    const ay = linAxis('left', area, 0, 100, ticksOf(range(0, 100, 20)), 'Response (%)');
    const defs = [
      ['Control', TAB.blue, false, (x) => 10 + 8 * x],
      ['Treated', TAB.orange, false, (x) => 4 + 6 * x],
      ['Recovered', TAB.green, true, (x) => 15 + 4.5 * x],
    ];
    const norm = linNorm(ax, ay);
    const pts = [];
    defs.forEach(([, , , f], s) => {
      const gen = () => {
        const x = 0.5 + 9 * rand();
        return { series: s, x: round(x, 3), y: round(clamp(f(x) + 6 * gauss(rand), 2, 98), 3) };
      };
      pts.push(...apart(14, gen, pts, 0.035, norm));
    });
    for (const p of pts) {
      const [, rgb, hollow] = defs[p.series];
      marker(ctx, ax.map(p.x), ay.map(p.y), 'circle', 8, rgb, { hollow, lw: 1.5 });
    }
    spines(ctx, area, st.lw);
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    const leg = legend(
      ctx,
      area.x0 + 12,
      area.y0 + 10,
      defs.map(([n, rgb, hollow], s) => ({
        series: s,
        label: n,
        swatch: markerSwatch('circle', rgb, { hollow, lw: 1.5 }),
      })),
      st,
      { frame: true },
    );
    return {
      kind: 'scatter',
      plotArea: rbox(area),
      frame: true,
      axes,
      series: defs.map(([n, rgb, hollow]) => series(n, rgb, 'circle', hollow, null, { size: 8 })),
      points: pts.map((p) => pointTruth(p, ax, ay)),
      legend: leg,
    };
  }

  function scatterShapes(ctx, box, rand) {
    const st = MPL;
    const rgb = [33, 64, 154];
    const area = areaIn(box, { l: 80, r: 130, t: 30, b: 60 }, st.lw);
    const ax = linAxis('bottom', area, 0, 50, ticksOf(range(0, 50, 10)), 'Time (min)');
    const ay = linAxis(
      'left',
      area,
      0,
      1,
      ticksOf(range(0, 1, 0.2), (v) => v.toFixed(1)),
      'Fraction bound',
    );
    const shapes = ['circle', 'square', 'triangle-up'];
    const names = ['pH 5.5', 'pH 6.5', 'pH 7.4'];
    const rates = [0.12, 0.06, 0.025];
    const norm = linNorm(ax, ay);
    const pts = [];
    shapes.forEach((_, s) => {
      const gen = () => {
        const x = 2 + 46 * rand();
        return {
          series: s,
          x: round(x, 3),
          y: round(clamp(1 - Math.exp(-rates[s] * x) + 0.04 * gauss(rand), 0.02, 0.98), 4),
        };
      };
      pts.push(...apart(10, gen, pts, 0.04, norm));
    });
    for (const p of pts) marker(ctx, ax.map(p.x), ay.map(p.y), shapes[p.series], 9, rgb);
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    const leg = legend(
      ctx,
      area.x1 + 20,
      area.y0 + 10,
      names.map((n, s) => ({ series: s, label: n, swatch: markerSwatch(shapes[s], rgb) })),
      st,
    );
    return {
      kind: 'scatter',
      plotArea: rbox(area),
      axes,
      series: names.map((n, s) => series(n, rgb, shapes[s], false, null, { size: 9 })),
      points: pts.map((p) => pointTruth(p, ax, ay)),
      legend: leg,
    };
  }

  function scatterErr(ctx, box, rand) {
    const st = MPL;
    const rgb = TAB.red;
    const area = areaIn(box, { l: 80, r: 30, t: 30, b: 60 }, st.lw);
    const ax = linAxis('bottom', area, 0, 20, ticksOf(range(0, 20, 5)), 'Particle size (nm × 10)');
    const ay = linAxis('left', area, 0, 10, ticksOf(range(0, 10, 2)), 'Uptake (a.u.)');
    const pts = Array.from({ length: 8 }, (_, i) => {
      const x = round(2.5 + i * 2.1 + 0.6 * (rand() - 0.5), 3);
      const y = round(clamp(1.5 + 0.35 * x + 0.8 * gauss(rand), 1.5, 8.5), 3);
      const ex = [0.3 + 1.2 * rand(), 0.3 + 1.2 * rand()];
      const ey = [0.2 + 0.8 * rand(), 0.2 + 0.8 * rand()];
      return {
        series: 0,
        x,
        y,
        err: { x: [x - ex[0], x + ex[1]].map((v) => round(v, 3)), y: [y - ey[0], y + ey[1]].map((v) => round(v, 3)) },
      };
    });
    for (const p of pts) {
      const c = { x: ax.map(p.x), y: ay.map(p.y) };
      errBar(ctx, c, ay.map(p.err.y[0]), ay.map(p.err.y[1]), { cap: 6, lw: 1, rgb });
      errBar(ctx, c, ax.map(p.err.x[0]), ax.map(p.err.x[1]), { cap: 6, lw: 1, rgb, horizontal: true });
    }
    for (const p of pts) marker(ctx, ax.map(p.x), ay.map(p.y), 'circle', 8, rgb);
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    return {
      kind: 'scatter',
      plotArea: rbox(area),
      axes,
      series: [series('Series 1', rgb, 'circle', false, null, { size: 8 })],
      points: pts.map((p) => pointTruth(p, ax, ay)),
    };
  }

  function scatterLog(ctx, box, rand) {
    const st = MPL;
    const area = areaIn(box, { l: 80, r: 30, t: 30, b: 60 }, st.lw);
    const dec = (a, b) => range(a, b, 1).map((k) => 10 ** k);
    const minors = (a, b) => range(a, b - 1, 1).flatMap((k) => range(2, 9, 1).map((m) => rv(m * 10 ** k)));
    const lab = (v) => `10^${num(Math.round(Math.log10(v)))}`;
    const ax = axis({
      side: 'bottom',
      scale: 'log10',
      v0: 1,
      v1: 1000,
      p0: area.x0,
      p1: area.x1,
      at: area.y1,
      ticks: ticksOf(dec(0, 3), lab),
      minor: minors(0, 3),
      title: 'Dose (ng)',
    });
    const ay = axis({
      side: 'left',
      scale: 'log10',
      v0: 0.01,
      v1: 100,
      p0: area.y1,
      p1: area.y0,
      at: area.x0,
      ticks: ticksOf(dec(-2, 2).map(rv), lab),
      minor: minors(-2, 2),
      title: 'Expression (fold)',
    });
    const defs = [
      ['Free mRNA', TAB.blue, 'circle', (lx) => -1.6 + 0.5 * lx],
      ['LNP', TAB.orange, 'square', (lx) => -0.8 + 0.85 * lx],
    ];
    const norm = linNorm(ax, ay);
    const pts = [];
    defs.forEach(([, , , f], s) => {
      const gen = () => {
        const lx = 0.15 + 2.7 * rand();
        const ly = clamp(f(lx) + 0.25 * gauss(rand), -1.85, 1.85);
        return { series: s, x: round(10 ** lx, 4), y: round(10 ** ly, 5) };
      };
      pts.push(...apart(15, gen, pts, 0.035, norm));
    });
    for (const p of pts) marker(ctx, ax.map(p.x), ay.map(p.y), defs[p.series][2], 8, defs[p.series][1]);
    spines(ctx, area, st.lw);
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    const leg = legend(
      ctx,
      area.x0 + 12,
      area.y0 + 10,
      defs.map(([n, rgb, shape], s) => ({ series: s, label: n, swatch: markerSwatch(shape, rgb) })),
      st,
      { frame: true },
    );
    return {
      kind: 'scatter',
      plotArea: rbox(area),
      frame: true,
      axes,
      series: defs.map(([n, rgb, shape]) => series(n, rgb, shape, false, null, { size: 8 })),
      points: pts.map((p) => pointTruth(p, ax, ay)),
      legend: leg,
    };
  }

  function scatterTopRight(ctx, box, rand) {
    const st = MPL;
    const rgb = TAB.purple;
    const area = areaIn(box, { l: 30, r: 85, t: 70, b: 30 }, st.lw);
    const ax = linAxis(
      'top',
      area,
      0,
      1,
      ticksOf(range(0, 1, 0.2), (v) => v.toFixed(1)),
      'Normalized position',
    );
    const ay = linAxis('right', area, -5, 5, ticksOf(range(-5, 5, 2.5)), 'log₂ fold change');
    const norm = linNorm(ax, ay);
    const gen = () => {
      const x = 0.05 + 0.9 * rand();
      return { series: 0, x: round(x, 4), y: round(clamp(-4 + 8 * x + 0.8 * gauss(rand), -4.6, 4.6), 4) };
    };
    const pts = apart(12, gen, [], 0.04, norm);
    for (const p of pts) marker(ctx, ax.map(p.x), ay.map(p.y), 'circle', 8, rgb);
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    return {
      kind: 'scatter',
      plotArea: rbox(area),
      axes,
      series: [series('Series 1', rgb, 'circle', false, null, { size: 8 })],
      points: pts.map((p) => pointTruth(p, ax, ay)),
    };
  }

  function lineMarkers(ctx, box, rand) {
    const st = PRISM;
    const days = [0, 3, 7, 10, 14, 17, 21];
    const defs = [
      ['PBS', [0, 0, 0], 'circle', 'solid', [], 0.12],
      ['LNP-A', NPG[0], 'square', 'dashed', [8, 5], 0.08],
      ['LNP-B', NPG[3], 'triangle-up', 'dotted', [2, 3], 0.04],
    ];
    const area = areaIn(box, { l: 90, r: 130, t: 30, b: 62 }, st.lw);
    const ax = linAxis('bottom', area, -1, 22, ticksOf([0, 7, 14, 21]), 'Days after treatment');
    const ay = linAxis('left', area, 0, 1500, ticksOf(range(0, 1500, 500)), 'Tumour volume (mm³)');
    const pts = [];
    const lines = defs.map(([, , , style, , r], s) => {
      const ys = days.map((d) => {
        const mice = Array.from({ length: 6 }, () => 100 * Math.exp(r * d) * (1 + 0.15 * gauss(rand)));
        const m = mean(mice);
        const sem = sd(mice) / Math.sqrt(6);
        pts.push({ series: s, x: d, y: m, err: { y: [m - sem, m + sem] } });
        return m;
      });
      return { series: s, xs: days, ys: ys.map(rv), style };
    });
    for (const p of pts) {
      const rgb = defs[p.series][1];
      errBar(ctx, { x: ax.map(p.x) }, ay.map(p.err.y[0]), ay.map(p.err.y[1]), { cap: 7, lw: 1.5, rgb });
    }
    for (const l of lines) {
      const [, rgb, , , dash] = defs[l.series];
      line(
        ctx,
        l.xs.map((x, i) => [ax.map(x), ay.map(l.ys[i])]),
        rgb,
        2,
        dash,
      );
    }
    for (const p of pts) marker(ctx, ax.map(p.x), ay.map(p.y), defs[p.series][2], 9, defs[p.series][1]);
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    const leg = legend(
      ctx,
      area.x1 + 20,
      area.y0 + 10,
      defs.map(([n, rgb, shape, , dash], s) => ({ series: s, label: n, swatch: lineSwatch(rgb, 2, dash, shape) })),
      st,
    );
    return {
      kind: 'line',
      plotArea: rbox(area),
      axes,
      series: defs.map(([n, rgb, shape, style]) => series(n, rgb, shape, false, style, { size: 9, lineWidth: 2 })),
      points: pts.map((p) => pointTruth(p, ax, ay)),
      lines: lines.map((l) => ({ ...l, page: l.xs.map((x, i) => pt(ax.map(x), ay.map(l.ys[i]))) })),
      legend: leg,
      errorLabel: 'SEM',
    };
  }

  function lineDense(ctx, box, rand) {
    const st = MPL;
    const area = areaIn(box, { l: 80, r: 30, t: 30, b: 60 }, st.lw);
    const ax = linAxis('bottom', area, 0, 10, ticksOf(range(0, 10, 2)), 'Time (s)');
    const ay = linAxis('left', area, -1.25, 1.25, ticksOf(range(-1, 1, 0.5)), 'Signal (mV)');
    const phase = rand() * 0.3;
    const xs = Array.from({ length: 200 }, (_, i) => rv((i * 10) / 199));
    const defs = [
      ['Measured', TAB.blue, 'solid', [], (x) => Math.sin(1.2 * x + phase) * Math.exp(-0.08 * x)],
      ['Model', TAB.orange, 'dashed', [6, 3], (x) => 0.7 * Math.cos(0.8 * x + 0.5) - 0.03 * x],
    ];
    const lines = defs.map(([, , style, , f], s) => ({ series: s, xs, ys: xs.map((x) => rv(f(x))), style }));
    for (const l of lines)
      line(
        ctx,
        l.xs.map((x, i) => [ax.map(x), ay.map(l.ys[i])]),
        defs[l.series][1],
        1.5,
        defs[l.series][3],
      );
    spines(ctx, area, st.lw);
    const axes = { x: drawAxis(ctx, ax, st), y: drawAxis(ctx, ay, st) };
    const leg = legend(
      ctx,
      area.x1 - 130,
      area.y0 + 10,
      defs.map(([n, rgb, , dash], s) => ({ series: s, label: n, swatch: lineSwatch(rgb, 1.5, dash) })),
      st,
      { frame: true },
    );
    return {
      kind: 'line',
      plotArea: rbox(area),
      frame: true,
      axes,
      series: defs.map(([n, rgb, style]) => series(n, rgb, null, false, style, { lineWidth: 1.5 })),
      lines: lines.map((l) => ({ ...l, page: l.xs.map((x, i) => pt(ax.map(x), ay.map(l.ys[i]))) })),
      legend: leg,
    };
  }

  // ---- polar ----
  // Chart angles (degrees from the chart's zero, in its direction) to page angles (degrees, atan2 of page
  // dx, dy: 0 points right, 90 down).
  function polarFrame(c, R, zeroDeg, clockwise) {
    const page = (deg) => zeroDeg + (clockwise ? deg : -deg);
    const at = (r, deg) => ({ x: c.x + r * Math.cos(page(deg) * DEG), y: c.y + r * Math.sin(page(deg) * DEG) });
    // Fills the annular wedge r0..r1 from chart angle d0 to d1.
    const wedge = (ctx, r0, r1, d0, d1) => {
      ctx.beginPath();
      ctx.arc(c.x, c.y, r1, page(d0) * DEG, page(d1) * DEG, !clockwise);
      if (r0 > 0) ctx.arc(c.x, c.y, r0, page(d1) * DEG, page(d0) * DEG, clockwise);
      else ctx.lineTo(c.x, c.y);
      ctx.closePath();
    };
    return { c, R, zeroDeg, clockwise, page, at, wedge };
  }
  const polarTruth = (f, extra) => ({
    center: pt(f.c.x, f.c.y),
    radius: r3(f.R),
    zeroDeg: f.zeroDeg,
    clockwise: f.clockwise,
    ...extra,
  });
  const dark = (rgb) => 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] < 150;

  // Pie and donut rings: rings [{r0, r1, slices: [{name, value, rgb}]}] (radii as fractions of R).
  function pieChart(ctx, box, o) {
    const st = MPL;
    const R = Math.round(0.36 * Math.min(box.w, box.h));
    const f = polarFrame(
      { x: Math.round(box.x + 0.4 * box.w), y: Math.round(box.y + 0.52 * box.h) },
      R,
      o.zeroDeg,
      o.clockwise,
    );
    const slices = [];
    const rings = o.rings.map((ring, ri) => {
      const total = ring.slices.reduce((a, s) => a + s.value, 0);
      let a = 0;
      for (const s of ring.slices) {
        const percent = (100 * s.value) / total;
        const d0 = a;
        const d1 = a + 3.6 * percent;
        a = d1;
        f.wedge(ctx, ring.r0 * R, ring.r1 * R, d0, d1);
        ctx.fillStyle = css(s.rgb);
        ctx.fill();
        if (o.edges) {
          ctx.strokeStyle = css(WHITE);
          ctx.lineWidth = 1.5;
          ctx.lineJoin = 'round';
          ctx.stroke();
        }
        slices.push({
          ring: ri,
          name: s.name,
          value: rv(s.value),
          percent: rv(percent),
          startDeg: rv(d0),
          endDeg: rv(d1),
          rgb: s.rgb,
          d0,
          d1,
          r: ring,
        });
      }
      return { r0: r3(ring.r0 * R), r1: r3(ring.r1 * R), total: rv(total) };
    });
    for (const s of slices) {
      const mid = (s.d0 + s.d1) / 2;
      if (s.r.printed && s.percent >= 4) {
        const p = f.at(((s.r.r0 + s.r.r1) / 2 + (s.r.r0 ? 0 : 0.1)) * R, mid);
        s.printed = `${s.percent.toFixed(1)}%`;
        s.printedBox = text(ctx, s.printed, p.x, p.y, {
          align: 'center',
          baseline: 'middle',
          size: st.size,
          bold: true,
          color: dark(s.rgb) ? WHITE : BLACK,
        });
      }
      if (o.names) {
        const p = f.at(1.12 * R, mid);
        const cos = Math.cos(f.page(mid) * DEG);
        s.nameBox = text(ctx, s.name, p.x, p.y, {
          align: cos > 0.1 ? 'left' : cos < -0.1 ? 'right' : 'center',
          baseline: 'middle',
          size: st.size,
        });
      }
    }
    let leg = null;
    if (o.legend) {
      const entries = slices.filter((s) => s.ring === o.rings.length - 1 || o.legendAll);
      leg = legend(
        ctx,
        f.c.x + R + 40,
        f.c.y - (entries.length * (st.size + 8)) / 2,
        entries.map((s) => ({ series: slices.indexOf(s), label: s.name, swatch: rectSwatch(s.rgb, null) })),
        st,
      );
      // Legend entries name slices (index into polar.slices), not series.
      leg.entries = leg.entries.map(({ series: slice, ...e }) => ({ slice, ...e }));
    }
    return {
      tool: 'polar',
      kind: o.kind,
      polar: polarTruth(f, {
        inner: r3(o.rings[0].r0 * R),
        rings,
        slices: slices.map(({ d0, d1, r, ...s }) => ({
          ...s,
          startPage: pt(f.at(r.r1 * R, d0).x, f.at(r.r1 * R, d0).y),
        })),
      }),
      ...(leg ? { legend: leg } : {}),
    };
  }
  const jitterValues = (rand, xs) => xs.map((v) => round(v * (1 + 0.2 * (rand() - 0.5)), 2));

  function pie(ctx, box, rand) {
    const names = ['Liver', 'Spleen', 'Lung', 'Kidney', 'Heart'];
    const values = jitterValues(rand, [45, 22, 15, 11, 7]);
    return pieChart(ctx, box, {
      kind: 'pie',
      zeroDeg: -90,
      clockwise: true,
      edges: true,
      legend: true,
      rings: [
        { r0: 0, r1: 1, printed: true, slices: names.map((name, i) => ({ name, value: values[i], rgb: NPG[i] })) },
      ],
    });
  }
  function donut(ctx, box, rand) {
    const names = ['Ionizable lipid', 'Helper lipid', 'Cholesterol', 'PEG-lipid'];
    const values = [50, 10, 38.5, 1.5].map((v, i) => (i < 3 ? round(v * (1 + 0.1 * (rand() - 0.5)), 2) : v));
    return pieChart(ctx, box, {
      kind: 'donut',
      zeroDeg: -90,
      clockwise: true,
      edges: true,
      legend: true,
      rings: [
        { r0: 0.5, r1: 1, printed: true, slices: names.map((name, i) => ({ name, value: values[i], rgb: NPG[i] })) },
      ],
    });
  }
  function donutNested(ctx, box, rand) {
    const inner = ['Lipids', 'Proteins', 'Nucleic acids'];
    const outer = [
      ['PC', 'PE'],
      ['Membrane', 'Cytosolic'],
      ['DNA', 'RNA'],
    ];
    const base = [
      [69, 160, 220],
      [235, 120, 60],
      [90, 175, 90],
    ];
    const tint = (rgb, k) => rgb.map((c) => Math.round(c + (255 - c) * k));
    const parts = outer.map((sub) => sub.map(() => round(8 + 25 * rand(), 2)));
    return pieChart(ctx, box, {
      kind: 'donut',
      zeroDeg: -90,
      clockwise: true,
      edges: true,
      legend: true,
      legendAll: true,
      rings: [
        {
          r0: 0.3,
          r1: 0.62,
          printed: true,
          slices: inner.map((name, i) => ({ name, value: rv(parts[i][0] + parts[i][1]), rgb: base[i] })),
        },
        {
          r0: 0.64,
          r1: 1,
          printed: false,
          slices: outer.flatMap((sub, i) =>
            sub.map((name, k) => ({ name, value: parts[i][k], rgb: tint(base[i], 0.3 + 0.3 * k) })),
          ),
        },
      ],
    });
  }
  function pieEast(ctx, box, rand) {
    const names = ['Responders', 'Partial', 'Stable', 'Progressive'];
    const values = jitterValues(rand, [35, 30, 20, 15]);
    const colors = [TAB.blue, TAB.orange, TAB.green, TAB.red];
    return pieChart(ctx, box, {
      kind: 'pie',
      zeroDeg: 0,
      clockwise: false,
      edges: false,
      names: true,
      rings: [
        { r0: 0, r1: 1, printed: true, slices: names.map((name, i) => ({ name, value: values[i], rgb: colors[i] })) },
      ],
    });
  }

  // Gray circles (or polygons) at the radial ticks, spokes, angle labels outside and radial labels.
  function polarGrid(ctx, f, st, o) {
    ctx.save();
    const radial = o.radial.map((v) => {
      const r = (v / o.max) * f.R;
      ctx.beginPath();
      if (o.polygon)
        o.angles.forEach((d, i) =>
          i ? ctx.lineTo(f.at(r, d).x, f.at(r, d).y) : ctx.moveTo(f.at(r, d).x, f.at(r, d).y),
        );
      else ctx.arc(f.c.x, f.c.y, r, 0, TAU);
      ctx.closePath();
      ctx.strokeStyle = css(v === o.max && o.outer ? BLACK : GRID);
      ctx.lineWidth = 1;
      ctx.stroke();
      return { value: v, r: r3(r) };
    });
    for (const d of o.angles) {
      const e = f.at(f.R, d);
      line(
        ctx,
        [
          [f.c.x, f.c.y],
          [e.x, e.y],
        ],
        GRID,
        1,
      );
    }
    ctx.restore();
    const angleTicks = o.angles.map((d, i) => {
      const p = f.at(f.R * 1.1 + 6, d);
      const label = o.angleLabels[i];
      const box = text(ctx, label, p.x, p.y, { align: 'center', baseline: 'middle', size: st.size });
      const on = f.at(f.R, d);
      return { value: d, label, pageDeg: rv(((f.page(d) % 360) + 360) % 360), pos: pt(on.x, on.y), box };
    });
    return { radial, angleTicks };
  }
  function radialLabels(ctx, f, st, radial, deg) {
    return radial.map((t) => {
      const p = f.at(t.r, deg);
      const box = text(ctx, num(t.value), p.x + 3, p.y - 2, {
        baseline: 'bottom',
        size: st.size - 2,
        color: [80, 80, 80],
      });
      return { ...t, label: num(t.value), pos: pt(p.x, p.y), box };
    });
  }

  function radar(ctx, box, rand) {
    const st = MPL;
    const R = Math.round(0.34 * Math.min(box.w, box.h));
    const f = polarFrame({ x: Math.round(box.x + 0.42 * box.w), y: Math.round(box.y + 0.53 * box.h) }, R, -90, true);
    const spokes = ['Potency', 'Stability', 'Safety', 'Yield', 'Cost', 'Scalability'];
    const angles = spokes.map((_, i) => i * 60);
    const grid = polarGrid(ctx, f, st, { radial: [1, 2, 3, 4, 5], max: 5, polygon: true, angles, angleLabels: spokes });
    const defs = [
      ['LNP-A', NPG[0]],
      ['LNP-B', NPG[3]],
    ];
    const values = defs.map(() => spokes.map(() => round(1 + 4 * rand(), 1)));
    const radarTruth = values.map((vs, s) => {
      const page = vs.map((v, i) => f.at((v / 5) * R, angles[i]));
      ctx.beginPath();
      page.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = css(defs[s][1], 0.2);
      ctx.fill();
      ctx.strokeStyle = css(defs[s][1]);
      ctx.lineWidth = 2;
      ctx.stroke();
      for (const p of page) marker(ctx, p.x, p.y, 'circle', 6, defs[s][1]);
      return { series: s, values: vs, page: page.map((p) => pt(p.x, p.y)) };
    });
    const ticks = radialLabels(ctx, f, st, grid.radial, 0);
    const leg = legend(
      ctx,
      box.x + box.w - 130,
      box.y + 30,
      defs.map(([n, rgb], s) => ({ series: s, label: n, swatch: lineSwatch(rgb, 2, [], 'circle') })),
      st,
    );
    return {
      tool: 'polar',
      kind: 'radar',
      series: defs.map(([n, rgb]) => series(n, rgb, 'circle', false, 'solid', { size: 6, fillAlpha: 0.2 })),
      polar: polarTruth(f, {
        spokes: grid.angleTicks.map((t, i) => ({
          name: spokes[i],
          angleDeg: t.value,
          pageDeg: t.pageDeg,
          end: t.pos,
          box: t.box,
        })),
        radial: { scale: 'linear', v0: 0, v1: 5, ticks: ticks },
        radar: radarTruth,
      }),
      legend: leg,
    };
  }

  function rose(ctx, box, rand) {
    const st = MPL;
    const R = Math.round(0.36 * Math.min(box.w, box.h));
    const f = polarFrame({ x: Math.round(box.x + 0.5 * box.w), y: Math.round(box.y + 0.52 * box.h) }, R, -90, true);
    const angles = range(0, 330, 30);
    const fill = NPG[1];
    const values = angles.map((d) => Math.max(1, Math.round(5 + 4 * Math.cos((d - 60) * DEG) + 2 * gauss(rand))));
    const bins = values.map((v, i) => {
      const r = (Math.min(v, 10) / 10) * R;
      f.wedge(ctx, 0, r, angles[i], angles[i] + 30);
      ctx.fillStyle = css(fill);
      ctx.fill();
      ctx.strokeStyle = css([40, 40, 40]);
      ctx.lineWidth = 1;
      ctx.stroke();
      return { bin: i, startDeg: angles[i], endDeg: angles[i] + 30, value: Math.min(v, 10), r: r3(r) };
    });
    const grid = polarGrid(ctx, f, st, {
      radial: [2, 4, 6, 8, 10],
      max: 10,
      angles,
      angleLabels: angles.map((d) => `${d}°`),
      outer: true,
    });
    const ticks = radialLabels(ctx, f, st, grid.radial, 15);
    return {
      tool: 'polar',
      kind: 'rose',
      series: [series('Series 1', fill, null, false, null, { edge: [40, 40, 40] })],
      polar: polarTruth(f, {
        angleTicks: grid.angleTicks,
        radial: { scale: 'linear', v0: 0, v1: 10, ticks },
        rose: bins,
      }),
    };
  }

  function polarScatter(ctx, box, rand) {
    const st = MPL;
    const R = Math.round(0.36 * Math.min(box.w, box.h));
    const f = polarFrame({ x: Math.round(box.x + 0.45 * box.w), y: Math.round(box.y + 0.52 * box.h) }, R, 0, false);
    const angles = range(0, 315, 45);
    const grid = polarGrid(ctx, f, st, {
      radial: [0.25, 0.5, 0.75, 1],
      max: 1,
      angles,
      angleLabels: angles.map((d) => `${d}°`),
      outer: true,
    });
    const defs = [
      ['Cells', TAB.blue, 'circle', 7],
      ['Beads', TAB.orange, 'triangle-up', 8],
    ];
    // Normalized as x, y on the unit disc so the spacing is the same at any size.
    const norm = (p) => ({ x: p.r * Math.cos(p.theta * DEG), y: p.r * Math.sin(p.theta * DEG) });
    const pts = [];
    defs.forEach((_, s) => {
      const gen = () => ({ series: s, theta: round(360 * rand(), 2), r: round(0.15 + 0.78 * rand(), 4) });
      pts.push(...apart(18, gen, pts, 0.1, norm));
    });
    for (const p of pts) {
      const q = f.at(p.r * R, p.theta);
      marker(ctx, q.x, q.y, defs[p.series][2], defs[p.series][3], defs[p.series][1]);
    }
    const ticks = radialLabels(ctx, f, st, grid.radial, 22.5);
    const leg = legend(
      ctx,
      box.x + box.w - 120,
      box.y + 30,
      defs.map(([n, rgb, shape], s) => ({ series: s, label: n, swatch: markerSwatch(shape, rgb) })),
      st,
    );
    return {
      tool: 'polar',
      kind: 'polar-scatter',
      series: defs.map(([n, rgb, shape, size]) => series(n, rgb, shape, false, null, { size })),
      polar: polarTruth(f, {
        angleTicks: grid.angleTicks,
        radial: { scale: 'linear', v0: 0, v1: 1, ticks },
        points: pts.map((p) => {
          const q = f.at(p.r * R, p.theta);
          return { series: p.series, theta: p.theta, r: p.r, page: pt(q.x, q.y) };
        }),
      }),
      legend: leg,
    };
  }

  const CHARTS = {
    'bar-simple': barSimple,
    'bar-grouped': barGrouped,
    'bar-stacked': barStacked,
    'bar-horizontal': barHorizontal,
    'bar-hollow': barHollow,
    'bar-log': barLog,
    box: (ctx, box, rand) => boxChart(ctx, box, rand, false),
    'box-hollow': (ctx, box, rand) => boxChart(ctx, box, rand, true),
    'scatter-3series': scatter3,
    'scatter-shapes': scatterShapes,
    'scatter-errorbars': scatterErr,
    'scatter-log': scatterLog,
    'scatter-axes-topright': scatterTopRight,
    'line-markers': lineMarkers,
    'line-dense': lineDense,
    'axis-break': axisBreak,
    pie,
    donut,
    'donut-nested': donutNested,
    'pie-start-east-ccw': pieEast,
    radar,
    rose,
    'polar-scatter': polarScatter,
  };

  // job: {width, height, charts: [{name, box: {x, y, w, h}, label?}]}
  window.renderJob = (job) => {
    const canvas = document.createElement('canvas');
    canvas.width = job.width;
    canvas.height = job.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, job.width, job.height);
    const charts = job.charts.map((c) => {
      ctx.save();
      const t = CHARTS[c.name](ctx, c.box, seeded(c.name));
      ctx.restore();
      const truth = { name: c.name, tool: 'plot', ...t };
      if (c.label) {
        truth.label = c.label;
        truth.labelBox = text(ctx, c.label, c.box.x + 6, c.box.y + 6, { baseline: 'top', size: 24, bold: true });
        truth.box = { x0: c.box.x, y0: c.box.y, x1: c.box.x + c.box.w, y1: c.box.y + c.box.h };
      }
      return truth;
    });
    const rgba = ctx.getImageData(0, 0, job.width, job.height).data;
    const rgb = new Uint8Array(job.width * job.height * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      rgb[j] = rgba[i];
      rgb[j + 1] = rgba[i + 1];
      rgb[j + 2] = rgba[i + 2];
    }
    let bin = '';
    for (let i = 0; i < rgb.length; i += 0x8000) bin += String.fromCharCode(...rgb.subarray(i, i + 0x8000));
    return { rgb: btoa(bin), charts };
  };
}

// ---- PNG (RGB, 8 bit) with a per-row filter chosen by the minimum sum of absolute differences ----
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const t = Buffer.from(type);
  const len = Buffer.alloc(4);
  const sum = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, sum]);
}
function png(width, height, rgb) {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  const zero = Buffer.alloc(stride);
  const out = [0, 1, 2, 4].map(() => Buffer.alloc(stride));
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const row = rgb.subarray(y * stride, (y + 1) * stride);
    const up = y ? rgb.subarray((y - 1) * stride, y * stride) : zero;
    let best = 0;
    let bestSum = Number.POSITIVE_INFINITY;
    [0, 1, 2, 4].forEach((type, k) => {
      const o = out[k];
      let sum = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= 3 ? row[i - 3] : 0;
        const c = i >= 3 ? up[i - 3] : 0;
        const pred = type === 0 ? 0 : type === 1 ? a : type === 2 ? up[i] : paeth(a, up[i], c);
        const v = (row[i] - pred) & 255;
        o[i] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) {
        bestSum = sum;
        best = k;
      }
    });
    raw[y * (stride + 1)] = [0, 1, 2, 4][best];
    out[best].copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const json = (v) => `${JSON.stringify(v, null, 2)}\n`;

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: `(${browserLib.toString()})();` });
  const render = async (name, job) => {
    const { rgb, charts } = await page.evaluate((j) => window.renderJob(j), job);
    const file = png(job.width, job.height, Buffer.from(rgb, 'base64'));
    writeFileSync(new URL(`${name}.png`, OUT), file);
    return { charts, kb: Math.round(file.length / 1024) };
  };
  for (const name of SINGLE) {
    const W = 700;
    const H = 500;
    const { charts, kb } = await render(name, {
      width: W,
      height: H,
      charts: [{ name, box: { x: 0, y: 0, w: W, h: H } }],
    });
    writeFileSync(new URL(`${name}.json`, OUT), json({ image: `${name}.png`, width: W, height: H, ...charts[0] }));
    console.log(`${name}.png ${kb} KB`);
  }
  for (const [name, list] of Object.entries(PAGES)) {
    const W = 1600;
    const H = 1100;
    const boxes = list.map((chart, i) => ({
      name: chart,
      label: 'abcd'[i],
      box: { x: 10 + (i % 2) * 790, y: 10 + Math.floor(i / 2) * 545, w: 780, h: 535 },
    }));
    const { charts, kb } = await render(name, { width: W, height: H, charts: boxes });
    writeFileSync(new URL(`${name}.json`, OUT), json({ name, image: `${name}.png`, width: W, height: H, charts }));
    console.log(`${name}.png ${kb} KB`);
  }
} finally {
  await browser.close();
}
// Biome checks src/**/*.json too, so the truth files get its formatting.
execFileSync(
  fileURLToPath(new URL('../node_modules/.bin/biome', import.meta.url)),
  ['format', '--write', fileURLToPath(OUT)],
  {
    stdio: 'ignore',
  },
);
