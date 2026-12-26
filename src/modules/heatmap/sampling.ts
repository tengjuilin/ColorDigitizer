import { rgbToLab } from 'colormeris';
import {
  colorbarBins,
  colorbarSamples,
  colorStatus,
  labelBins,
  labToT,
  makeValueFn,
  nearestBin,
} from '@/core/imaging/colorbar.ts';
import { cellSampler, dotMeasurer } from '@/core/imaging/grid.ts';
import { colorbarProblem, ticksWithT } from '@/core/project/project.ts';
import type {
  CellCounts,
  CellStatus,
  Colorbar,
  ColorbarSample,
  ErrorResult,
  Grid,
  HeatmapCell,
  HeatmapResult,
  Lab,
  LabelledBin,
  OpenSide,
  Panel,
  PanelSettings,
  PixelImage,
  Rgb,
} from '@/shared/types/index.ts';

/** What matchColor needs of a calibrated panel. */
interface MatchContext {
  samples: ColorbarSample[];
  bins: LabelledBin[] | null;
  valueAt: (t: number) => number;
  settings: PanelSettings;
}

// Combine grid sampling and colorbar calibration into a value matrix.

// Returns a description of what is still missing before extraction, or null.
export function panelProblem(panel: Panel): string | null {
  if (!panel.grid.corners) return 'Place the grid corners.';
  // Dot centers give the cell spacing only with at least two dots per side.
  if (panel.grid.anchor === 'centers' && (panel.grid.rows < 2 || panel.grid.cols < 2))
    return 'Set at least 2 rows and 2 columns for dot centers.';
  return colorbarProblem(panel);
}

// Matches a cell color to the bar once (heatmaps repeat colors a lot).
// Returns {t, value, deltaE, status, end?, open?, reason?, bin?, flagged}; value is
// NaN for an off-map color. On a binned bar the cell takes its nearest
// bin's middle value (bins from labelBins in core/imaging/colorbar.ts).
function matchColor(lab: Lab, ctx: MatchContext) {
  const { samples, bins, valueAt, settings } = ctx;
  let match: { t: number; deltaE: number; lab?: Lab };
  let value: number;
  let open: OpenSide | null = null;
  let bin = 0;
  let endT: number;
  if (bins) {
    const near = nearestBin(lab, bins, settings.distance);
    bin = near.index;
    const b = bins[bin];
    match = { t: (b.t0 + b.t1) / 2, deltaE: near.deltaE, lab: b.lab };
    value = b.value;
    open = b.open;
    // Only an end bin can hold cells past the bar's end.
    endT = bin === 0 ? b.t0 : bin === bins.length - 1 ? b.t1 : match.t;
  } else {
    match = labToT(lab, samples, settings.distance);
    value = valueAt(match.t);
    endT = match.t;
  }
  const s = colorStatus(lab, { ...match, t: endT }, samples, settings.maxDeltaE);
  if (s.status === 'clamped') {
    // Every cell past one end reads as that end (its spot on a flat end is
    // arbitrary), and the true value lies past it: below or above.
    const [tEnd, tOther] = s.end === 'start' ? [0, 1] : [1, 0];
    open = valueAt(tEnd) >= valueAt(tOther) ? 'above' : 'below';
    value = bins ? bins[s.end === 'start' ? 0 : bins.length - 1].value : valueAt(tEnd);
  }
  if (s.status === 'off-map') value = NaN;
  return {
    t: match.t,
    value,
    deltaE: match.deltaE,
    status: s.status,
    ...(s.end ? { end: s.end } : {}),
    ...(s.reason ? { reason: s.reason } : {}),
    ...(open && s.status !== 'off-map' ? { open } : {}),
    ...(bins ? { bin } : {}),
    flagged: s.status === 'off-map' || match.deltaE > settings.maxDeltaE,
  };
}
type Match = ReturnType<typeof matchColor>;

// The colorbar read from the image, with the match of every color seen so far.
// It depends only on the image, the colorbar and the settings, so it is kept
// per image while they stay the same: dragging a grid corner extracts on every
// pointer move and meets the same colors again.
interface BarReader extends MatchContext {
  matches: Map<number | string, Match>;
}
const MAX_MATCHES = 1 << 16;
const readers = new WeakMap<PixelImage, { key: string; reader: BarReader }>();

function barReader(img: PixelImage, cb: Colorbar, settings: PanelSettings): BarReader {
  const key = JSON.stringify([cb, settings]);
  const hit = readers.get(img);
  if (hit?.key === key) {
    if (hit.reader.matches.size > MAX_MATCHES) hit.reader.matches.clear();
    return hit.reader;
  }
  const samples = colorbarSamples(img, cb);
  const ticks = ticksWithT(cb);
  const reader: BarReader = {
    samples,
    bins: labelBins(colorbarBins(samples), ticks, cb.scale, samples.length),
    valueAt: makeValueFn(ticks, cb.scale)!,
    settings: { ...settings },
    matches: new Map(),
  };
  readers.set(img, { key, reader });
  return reader;
}

/** The sampled colors of a grid's cells in reading order; an empty dot-plot cell has no color. */
interface CellColors {
  rgb: (Rgb | null)[];
  /** The color as a Map key: a number for the usual whole and half levels, else its text. */
  key: (number | string)[];
  /** Dot radii (anchor 'centers'), else null. */
  radius: (number | null)[] | null;
}
const cellColorCache = new WeakMap<PixelImage, { key: string; colors: CellColors }>();

const colorKey = (rgb: Rgb) => {
  const [r, g, b] = [2 * rgb[0], 2 * rgb[1], 2 * rgb[2]];
  return Number.isInteger(r) && Number.isInteger(g) && Number.isInteger(b) ? (r * 512 + g) * 512 + b : rgb.join(',');
};

// Kept for the last grid read on each image: moving the colorbar, a tick or a
// setting extracts again (on every pointer move of a drag) with the grid where
// it was. The key holds every grid field the samplers read, by value, since
// panels are changed in place.
function cellColors(img: PixelImage, grid: Grid): CellColors {
  const { rows, cols, anchor, shape, sampleFraction } = grid;
  const key = [...grid.corners!.flatMap((p) => [p.x, p.y]), rows, cols, anchor, shape, sampleFraction]
    .map(String)
    .join();
  const hit = cellColorCache.get(img);
  if (hit?.key === key) return hit.colors;
  const sample = cellSampler(img, grid);
  const measure = anchor === 'centers' ? dotMeasurer(img, grid) : null;
  const colors: CellColors = { rgb: [], key: [], radius: measure && [] };
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const radius = measure ? measure(r, c) : null;
      const rgb = measure && !radius ? null : sample(r, c, radius);
      colors.rgb.push(rgb);
      colors.key.push(rgb ? colorKey(rgb) : '');
      colors.radius?.push(radius);
    }
  cellColorCache.set(img, { key, colors });
  return colors;
}

// {rgb, ...match}, with the optional fields only where the match has them:
// written out, since spreading was a fifth of an extraction.
function matchedCell(rgb: Rgb, m: Match): HeatmapCell {
  const cell = { rgb, t: m.t, value: m.value, deltaE: m.deltaE, status: m.status } as HeatmapCell;
  if (m.end) cell.end = m.end;
  if (m.reason) cell.reason = m.reason;
  if (m.open) cell.open = m.open;
  if (m.bin !== undefined) cell.bin = m.bin;
  cell.flagged = m.flagged;
  return cell;
}

// Counts of each cell status, and the share of valued cells that clamp to
// an end of the bar (a figure whose cells mostly go past its colorbar).
function countCells(cells: HeatmapCell[][]) {
  const counts: CellCounts = { cells: 0, ok: 0, flagged: 0, clamped: 0, offMap: 0, empty: 0, open: 0 };
  for (const row of cells)
    for (const c of row) {
      counts.cells++;
      if (c.status === 'off-map') counts.offMap++;
      else counts[c.status as Exclude<CellStatus, 'off-map'>]++;
      if (c.open) counts.open++;
    }
  const filled = counts.cells - counts.empty;
  return { counts, clampedShare: filled ? counts.clamped / filled : 0 };
}

// Result: {rows, cols, cells, samples, scale, bins, counts, clampedShare}
// or {error} when the panel is not fully calibrated.
// cells[r][c] = {rgb, t, value, deltaE, flagged, status, end?, open?, reason?, bin?, radius?, empty?}
// status: 'ok'; 'flagged' (deltaE > maxDeltaE, still valued); 'clamped'
// (past the bar's `end`, 'start' or 'end', valued as that end); 'off-map'
// (not a colormap color: value NaN, reason 'gray' | 'hue' | 'far'); 'empty'
// (a dot plot cell without a dot, value NaN). `flagged` is true for flagged
// and off-map cells and for clamped ones over maxDeltaE. `open` 'below' or
// 'above' says the value is a bound (≤ or ≥): clamped cells and cells in
// an open-ended bin. `bins` is null for a smooth bar, else
// [{t0, t1, rgb, lab, value, open}] (labelBins) and `bin` is a cell's index.
// With dot centers each cell is sampled inside its own dot (radius in image
// pixels).
export function extractPanel(img: PixelImage, panel: Panel): HeatmapResult | ErrorResult {
  const error = panelProblem(panel);
  if (error) return { error };
  const reader = barReader(img, panel.colorbar, panel.settings);
  const { samples, bins, matches } = reader;
  const { rows, cols } = panel.grid;
  const colors = cellColors(img, panel.grid);
  const cells: HeatmapCell[][] = [];
  for (let r = 0, i = 0; r < rows; r++) {
    const row: HeatmapCell[] = [];
    for (let c = 0; c < cols; c++, i++) {
      const rgb = colors.rgb[i];
      if (!rgb) {
        row.push({
          rgb: null,
          t: NaN,
          value: NaN,
          deltaE: NaN,
          flagged: false,
          status: 'empty',
          radius: null,
          empty: true,
        });
        continue;
      }
      let match = matches.get(colors.key[i]);
      if (!match) {
        match = matchColor(rgbToLab(rgb), reader);
        matches.set(colors.key[i], match);
      }
      const cell = matchedCell(rgb, match);
      if (colors.radius) cell.radius = colors.radius[i];
      row.push(cell);
    }
    cells.push(row);
  }
  return { rows, cols, cells, samples, scale: panel.colorbar.scale, bins, ...countCells(cells) };
}
