# Chart fixtures

Synthetic charts with known truth, for the Plot and Polar tools and the agent. `npm run fixtures` writes them with `scripts/make-charts.mjs`, which draws each chart with real text on a canvas in headless Chrome. The output is deterministic: the data are seeded per chart name, so a chart has the same values alone and on a composite page. Don't edit the files by hand.

- 23 single charts, 700 × 500 px: `bar-simple`, `bar-grouped`, `bar-stacked`, `bar-horizontal`, `bar-hollow`, `bar-log`, `axis-break`, `box`, `box-hollow`, `scatter-3series`, `scatter-shapes`, `scatter-errorbars`, `scatter-log`, `scatter-axes-topright`, `line-markers`, `line-dense`, `pie`, `donut`, `donut-nested`, `pie-start-east-ccw`, `radar`, `rose`, `polar-scatter`.
- 4 composite pages, 1600 × 1100 px (`page-1` … `page-4`). Each has 4 of the charts as panels a–d.

Each `<name>.png` (RGB) has a `<name>.json` with the truth. For painted images without text in unit tests, use `tests/helpers/chart-paint.ts`.

## Coordinates

Every position is in page pixels of the PNG, as continuous canvas coordinates. Pixel (x, y) covers [x, x + 1) × [y, y + 1), so its center is (x + 0.5, y + 0.5). A 1 px axis line at `at: 80.5` fills pixel column 80; a 2 px line at `at: 438` fills rows 437 and 438. Positions are rounded to 0.001 px and values to 1e-6. Boxes are `{x0, y0, x1, y1}`. Text boxes are the glyphs' measured ink bounds.

Indices refer into the chart's arrays: `series` → `series[i]`, `category` → `categories[i]`, `ring` → `polar.rings[i]`.

## Single chart

```text
{ image, width, height, name, tool: 'plot' | 'polar', kind, ...chart }
```

### Plot charts (`tool: 'plot'`)

- `kind`: `'bar' | 'box' | 'scatter' | 'line'`. Bars and boxes also have `orientation` (`'vertical' | 'horizontal'`) and `stacked`.
- `plotArea`: the box between the axis lines' centers. `frame: true` means matplotlib's top and right spines are drawn too, with no ticks on them.
- `axes.x`, `axes.y`: `{side, scale, ticks, minor?, line, title, segments?, breaks?}`.
  - `side`: `'bottom' | 'top' | 'left' | 'right'`.
  - `scale`: `'linear' | 'log10' | 'category'`.
  - `ticks`: `[{pos: {x, y}, value, label, box}]`. `pos` is where the tick mark meets the axis line's center. `label` is the printed text: `"10^2"` is printed as 10², and negative numbers use U+2212 "−". On a category axis, `value` is the category index.
  - `minor`: `[{pos, value}]`, minor ticks half as long (log axes).
  - `line`: `{from, to, at, width}`. `from` and `to` run along the axis; `at` is the line's center across it.
  - `title`: `{text, box}` or `null`.
  - A broken axis has `segments: [{v0, v1, from, to}]` (each piece maps v0..v1 linearly to page from..to) and `breaks: [{from, to}]` (the gap along the axis, from < to). In `axis-break`, the bars past the gap are drawn as `pieces` with the gap left white.
- Tick marks point outward, 6 px long at 2 px wide (Prism style) or 5 px long at 1 px wide (matplotlib style).
- `categories`: `[{name, center}]`. `center` is the page coordinate along the category axis.
- `series`: `[{name, rgb, marker, hollow, line, ...}]`.
  - `marker`: `'circle' | 'square' | 'diamond' | 'triangle-up' | 'triangle-down' | 'cross' | 'plus' | null`.
  - `line`: `'solid' | 'dashed' | 'dotted' | null`.
  - Extras: `size` (marker width, px), `lineWidth`, `edge` (bar or box outline color), `dots` (marker of the dots on bars), `meanMarker`.
  - A hollow bar series has `rgb` white and `hollow: true`.
- `points`: `[{series, x, y, page, err?, errPage?}]`.
  - `err`: `{x?: [lo, hi], y?: [lo, hi]}` as data values (absolute ends, not offsets). `errPage` holds the same ends along each axis.
  - In `line-markers`, the points are the markers on the lines.
- `bars`: `[{series, category, value, base, top, rect, err?, errPage?, errDrawn?, dots?, dotsPage?}]`.
  - `value` is the bar's value. For stacked bars, it is the segment's height, and `base` / `top` are the cumulative values.
  - `rect` is the bar's path. The outline stroke is centered on it.
  - On log axes, bars start at the axis minimum (`base: 1`). In `bar-log`, `value` is the geometric mean and `err` is mean ÷ / × geometric SD.
  - `errDrawn: 'upper'`: only the upper half is drawn, and the lower half is hidden inside the bar (`bar-grouped`).
  - `dots`: the replicate values. `dotsPage`: their page centers.
  - `errorLabel`, when present, names the error type (`'SEM'`, `'geometric SD'`); otherwise the error bars show the SD.
- `boxes`: `[{series, category, q, mean, values, rgb, page}]`.
  - `q`: `[min, q1, median, q3, max]`. Quartiles use linear interpolation (numpy's default), and the whiskers go to the min and max. There are no outliers.
  - `page`: `{center, halfWidth, capHalfWidth, q: [5 page coords along the value axis], mean}`. The mean is drawn as a black `+`.
- `lines`: `[{series, xs, ys, style, page}]`: the polyline's vertices, as data values and page points. In `line-dense`, each line has 200 samples.
- `legend`: `{box, entries: [{series, label, swatch: {x, y}, box}]}`, where `swatch` is the center of the sample.

### Polar charts (`tool: 'polar'`)

- `kind`: `'pie' | 'donut' | 'radar' | 'rose' | 'polar-scatter'`.
- `polar.center`, `polar.radius`.
- Angles:
  - A chart angle θ (degrees) starts at the chart's zero and grows in the chart's direction.
  - `zeroDeg` is the page angle of θ = 0. Page angles are atan2 of page (dx, dy) with y down: 0 points right, 90 down and −90 up.
  - The page angle of θ is `zeroDeg + (clockwise ? θ : −θ)`.
  - Pies start at 12 o'clock and go clockwise (`zeroDeg: -90, clockwise: true`). `pie-start-east-ccw` uses matplotlib's default (`zeroDeg: 0, clockwise: false`).
- Pie and donut:
  - `polar.inner`: the radius of the hole (0 for a pie).
  - `rings`: `[{r0, r1, total}]` (px, inner ring first).
  - `slices`: `[{ring, name, value, percent, startDeg, endDeg, rgb, startPage, printed?, printedBox?, nameBox?}]`.
    - `startDeg` and `endDeg` are chart angles, and `percent` = (end − start) / 3.6. Each ring sums to 100.
    - `startPage` is the slice's start boundary on the ring's outer edge.
    - `printed` is the printed percentage (1 decimal place; slices under 4% get none).
    - Pies and donuts have white 1.5 px edges between slices, except `pie-start-east-ccw`.
  - `legend.entries[].slice` indexes `polar.slices`.
  - Pies have no `series`.
- Radar:
  - `spokes`: `[{name, angleDeg, pageDeg, end, box}]`. `end` is the spoke's tip at `radius`, and `box` is the name's box.
  - `radial`: `{scale, v0, v1, ticks: [{value, r, label, pos, box}]}`. `r` is in px from the center, and `pos` is the label's anchor.
  - `radar`: `[{series, values (one per spoke), page}]`.
  - The radial value maps linearly: r = (value − v0) / (v1 − v0) · radius.
- Rose:
  - `angleTicks`: `[{value, label, pageDeg, pos, box}]`.
  - `radial`: as for a radar.
  - `rose`: `[{bin, startDeg, endDeg, value, r}]`, where `r` is the wedge's outer radius, proportional to the value.
- Polar scatter:
  - `angleTicks` and `radial`.
  - `points`: `[{series, theta (deg), r (value), page}]`.

## Composite page

```text
{ name, image, width, height, charts: [{label: 'a', labelBox, box, ...chart}] }
```

`box` is the panel's area on the page, and `labelBox` is the bold panel letter at its top-left. Each chart has the same fields as a single chart, with page coordinates of the composite image.

| Page   | a           | b                 | c            | d             |
| ------ | ----------- | ----------------- | ------------ | ------------- |
| page-1 | bar-simple  | scatter-3series   | line-markers | pie           |
| page-2 | bar-grouped | box               | scatter-log  | donut         |
| page-3 | bar-log     | bar-horizontal    | line-dense   | radar         |
| page-4 | bar-stacked | scatter-errorbars | rose         | polar-scatter |
