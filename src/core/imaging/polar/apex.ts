// A pie's center from its slice boundaries (pure): every boundary is a straight line through the apex. A circle
// fit to the rim of an anti-aliased or JPEG pie can be half a pixel off, which moves a slice's share by 0.1
// point; the boundaries pin it.
//
//   pieApex(img, center, r, rIn) → {center, lines, residual} | null
//
// Each boundary (from detectWedges) is crossed by short profiles at radii from 25% to 92% of the ring; on each,
// the boundary is where the two slice colors blend half way, or the middle of a separator line drawn between
// them, to a fraction of a pixel. A line through those points per boundary, and the point nearest all lines
// (least squares), is the apex. Null when fewer than 3 boundaries give a line or the lines do not meet (an
// exploded pie offsets its slices, so their boundaries miss the apex).

import type { PixelImage, Point, Rgb } from '@/shared/types/index.ts';
import { sampleRgb } from './circle.ts';
import { detectWedges } from './wedges.ts';

const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The boundary's offset (px, along `dir`) on a profile of samples every `step` px from −half to +half. */
function crossing(px: Rgb[], step: number, half: number): number | null {
  const n = px.length;
  const k = Math.max(2, Math.round(2 / step));
  const avg = (from: number, to: number) => {
    const s = [0, 0, 0];
    for (let i = from; i < to; i++) for (let ch = 0; ch < 3; ch++) s[ch] += px[i][ch];
    return s.map((v) => v / (to - from));
  };
  const A = avg(0, k);
  const B = avg(n - k, n);
  const AB = sub(B, A);
  const L2 = dot(AB, AB);
  if (L2 < 30 * 30) return null;
  // Off the A–B segment: a separator (white or dark) between the two slices. Not off the line: white past a
  // pink slice next to a red one lies on the line, beyond its pink end.
  const off = px.map((c) => {
    const d = sub(c, A);
    const t = Math.min(1, Math.max(0, dot(d, AB) / L2));
    const q = sub(
      d,
      AB.map((v) => v * t),
    );
    return Math.sqrt(dot(q, q));
  });
  const peak = Math.max(...off);
  if (peak > 40) {
    // Its middle: half way between its two edges, each where the profile is half way from the slice's color to
    // the separator's (a centroid of the off-line distance leans toward the slice that differs less from it).
    const S = px[off.indexOf(peak)];
    const dist = (c: number[], r: number[]) => Math.sqrt(dot(sub(c, r), sub(c, r)));
    const dA = dist(S, A);
    const dB = dist(S, B);
    const m = off.indexOf(peak);
    let e0: number | null = null;
    for (let i = m; i > 0; i--) {
      const f1 = dist(px[i], A) / dA;
      const f0 = dist(px[i - 1], A) / dA;
      if (f1 >= 0.5 && f0 < 0.5) {
        e0 = i - 1 + (0.5 - f0) / (f1 - f0);
        break;
      }
    }
    let e1: number | null = null;
    for (let i = m; i < n - 1; i++) {
      const f0 = dist(px[i], B) / dB;
      const f1 = dist(px[i + 1], B) / dB;
      if (f0 >= 0.5 && f1 < 0.5) {
        e1 = i + (f0 - 0.5) / (f0 - f1);
        break;
      }
    }
    return e0 === null || e1 === null ? null : ((e0 + e1) / 2) * step - half;
  }
  // Touching slices: where the blend is half way.
  const ts = px.map((c) => dot(sub(c, A), AB) / L2);
  for (let i = 1; i < n; i++)
    if (ts[i - 1] < 0.5 && ts[i] >= 0.5) return (i - 1 + (0.5 - ts[i - 1]) / (ts[i] - ts[i - 1])) * step - half;
  return null;
}

export function pieApex(
  img: PixelImage,
  center: Point,
  r: number,
  rIn = 0,
): { center: Point; lines: number; residual: number } | null {
  let c = { ...center };
  let lines = 0;
  let residual = 0;
  const t = r - rIn;
  for (let iter = 0; iter < 3; iter++) {
    const wedges = detectWedges(img, c, { r0: rIn, r1: r });
    if (wedges.length < 3) return null;
    const fitted: { p: Point; d: Point }[] = [];
    for (const w of wedges) {
      const a = w.a0;
      const pts: Point[] = [];
      for (let f = 0.25; f <= 0.921; f += 0.0335) {
        const rho = rIn + f * t;
        // Across the boundary: along the tangent, ±half px (no more than a fifth of the arc to the next one).
        const half = Math.min(8, Math.max(3, 0.12 * rho));
        const step = 0.25;
        const u = { x: Math.cos(a), y: Math.sin(a) };
        const v = { x: -u.y, y: u.x };
        const base = { x: c.x + rho * u.x, y: c.y + rho * u.y };
        const px: Rgb[] = [];
        for (let s = -half; s <= half + 1e-9; s += step)
          px.push(sampleRgb(img, base.x + s * v.x, base.y + s * v.y) as Rgb);
        const o = crossing(px, step, half);
        if (o !== null && Math.abs(o) < half - 1) pts.push({ x: base.x + o * v.x, y: base.y + o * v.y });
      }
      if (pts.length < 6) continue;
      // Total least squares line through the points.
      const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
      const my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
      let sxx = 0;
      let sxy = 0;
      let syy = 0;
      for (const p of pts)
        [sxx, sxy, syy] = [sxx + (p.x - mx) ** 2, sxy + (p.x - mx) * (p.y - my), syy + (p.y - my) ** 2];
      const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      const d = { x: Math.cos(th), y: Math.sin(th) };
      // Points off their line by more than a pixel: a label or a leader line, not a straight boundary.
      const bad = pts.filter((p) => Math.abs(-(p.x - mx) * d.y + (p.y - my) * d.x) > 1).length;
      if (bad <= pts.length / 4) fitted.push({ p: { x: mx, y: my }, d });
    }
    if (fitted.length < 3) return null;
    let a11 = 0;
    let a12 = 0;
    let a22 = 0;
    let b1 = 0;
    let b2 = 0;
    const ls = fitted.map(({ p, d }) => {
      const n = { x: -d.y, y: d.x };
      const k = n.x * p.x + n.y * p.y;
      [a11, a12, a22, b1, b2] = [a11 + n.x * n.x, a12 + n.x * n.y, a22 + n.y * n.y, b1 + n.x * k, b2 + n.y * k];
      return { n, k };
    });
    const det = a11 * a22 - a12 * a12;
    if (Math.abs(det) < 0.05 * fitted.length) return null;
    const x = { x: (a22 * b1 - a12 * b2) / det, y: (a11 * b2 - a12 * b1) / det };
    residual = Math.sqrt(ls.reduce((s, l) => s + (l.n.x * x.x + l.n.y * x.y - l.k) ** 2, 0) / ls.length);
    lines = fitted.length;
    const move = Math.hypot(x.x - c.x, x.y - c.y);
    if (move > 0.05 * r || residual > Math.max(1, 0.006 * r)) return null;
    c = x;
    if (move < 0.05) break;
  }
  return { center: c, lines, residual };
}
