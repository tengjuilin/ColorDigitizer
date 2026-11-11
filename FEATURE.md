# Feature plan: chart extraction (Plot and Polar tools)

Agreed with the user on 2026-11-10. Work happens on the `charts` branch.

## Plot tool redesign (2026-11-10, replaces the Plot parts below)

The user found automatic detection unreliable on real figures and asked to remove it before adding features. The Plot tool is now manual: the user calibrates and places every point. Everything below this section that describes Plot detection, the plot area, categories as objects, bars, boxes, lines, error bars or the Chart card is **superseded**. The Polar tool, Map's shared axes and the chart fixtures stay.

Decisions (Q&A with the user):
- **Removed**: the detectors (`core/chart/` bars, boxes, colors, dots, error-bars, frame, kind, lines, markers, morph), `plot/detect.ts`, `working-scale.ts`, `model.ts`, `plot-result.ts`, the Chart card, Detect, Exclude area, kind guessing, the `example-p7h.png` crop and their tests. `core/chart/axis-lines.ts` keeps only the tick-mark finder, for snapping. The Plot tool has **no plot area** (it hides the Grid and Colorbar cards). Map keeps its plot area and the shared Axes card (now Map only: categories and the Plot-only options were taken out).
- **Workflow** (sidebar): **Panels** (as in Heatmap) → **Axes** → **Datasets** → Results.
- **Plot type** in the Axes card: *Bar or box* (one value axis; the user allowed grouping bars and box plots), *Scatter*, *Line* (x and y axes). It decides which axes the card shows.
- **Axes**: two **axis points** per axis, each a click on a labelled tick plus a typed value, and a scale (Linear, Log10). Values are read **axis-aligned**: along the page direction the two points lie apart in (y for a vertical value axis), so a bar top gives the same value wherever along it it is clicked. A bar plot's **orientation** follows from its value axis (vertical bars when it runs up and down). Scatter and line need their x and y points to run different ways. Placing a third point starts the axis over; points can be dragged.
- **Snapping** (user: snap by default, off in Settings): a clicked or dragged axis point moves onto the nearest tick mark of an axis line within 8 screen px (`snapToAxisTick`); Alt places it as clicked; Settings → Matching → Plot → *Snap axis points to tick marks*.
- **Datasets**: a series has a name and a color (null: the Okabe–Ito palette by place; *Pick color* takes it from a click on a legend swatch or mark). *Add points* adds to the active series (the first point makes "Legend group 1"). Click a point to select it (and its series), drag to move, Delete / Backspace or *Delete point* to remove. Every element is a point in a series (user: "series of points"). In a bar plot a series has **one point per category**, its center value (bar top, mean, median), with no replicates (user, 2026-11-10); upper and lower error ends can be series of their own, also one point per category. Dots are not extracted. A click with *Add points* on a category that already has a point of the active series moves that point (`sameGroupPoint`: within 0.4 of the category spacing from the series' nearest point, or 15 screen px while there is no spacing yet; a skipped bar is two spacings apart, so it adds).
- **Categories** (user: "grouped by position"): points at about the same place along the category axis form one category, numbered in axis order and named "Axes group n" until renamed. They are listed in the Datasets card below the series, with each one's point count (user, 2026-11-10: categories show where the points are added); the Axes card's hint gives the bar orientation and how many categories there are. There are as many categories as the series with the most points (user, 2026-11-10). Those full series' points in axis order are the categories; every other series is fitted onto their middles in order with one shared offset (`groupBySeries` / `alignSeries`), because 1-D k-means on all positions moved a top clicked 12 px off the middle of its 31 px bar into the next category. Offsets repeat every spacing, so on vertical bars the legend order settles them: a series later in the Datasets list sits right of the full ones (user, 2026-11-10; Prism, matplotlib and ggplot draw so; horizontal bars have no rule, the smaller shift wins). A typed count in the Datasets card's Options that differs from the largest series falls back to optimal 1-D k-means. A series with two points in one category (a count set too small) is a clash: the Results card names it in a Notice.
- **Results**: bar plots one row per point (category, series, value); the wide CSV has a row per category and a column per series, a cell left empty on a clash. Scatter and line: series, x, y (line sorted along x); the wide CSV pairs x and y columns per series. Agent JSON: `[category, value]` or `[x, y]` tuples per series.
- **Hotkeys** (Plot group): V value axis points, X / Y x and y points, A add points, P pick legend group color.
- **UI words** (user, 2026-11-10): in the Plot tool a series is called a **legend group** ("Add legend group") and a category an **axes group**, in every user-facing text. Code, CSV headers and agent JSON keep `series` and `category`. Polar keeps "series".

## Context
FigExtract Agents reads heatmaps, ROI signal and maps. The user wants it to extract charts too: scatter and line plots, bar charts (incl. box plots), polar plots and pie charts. It should reuse the existing tools and get agent support in both modes. `example.pdf` already holds good real targets: log-scale bars with dots (p3 m, p), line + error bars and bars + dots (p5 d, e), a volcano scatter (p5 k), bars with dots and error bars (p7 c–e, g–i) and line plots with markers (p7 f, j).

### Decisions (from the Q&A)
- **Two new tools**: **Plot** (`#plot`: scatter, line, bar, box) and **Polar** (`#polar`: pie, donut incl. nested rings, polar scatter/line, radar, rose). Each panel has one main kind plus fixed extras: error bars, dots on bars, markers on lines. A bar + line combo needs two panels on one plot area. The kind is **auto-detected**, and the user or the agent can change it.
- **Automation**: the user calibrates (with snapping) and the app auto-detects elements. The user can add, move or delete them. Agent support in **both** modes (agent only and Jev decision).
- **Scatter/line**: multiple series, told apart by **color, marker shape and line style**. Error bars on x and y, with asymmetric ends. Log axes. Lines are sampled every N px or at a typed x step, plus the markers on the line. No bubble size or color-by-colorbar.
- **Bars**: grouped, stacked (segment height **and** cumulative top), horizontal, error bars, dots per category. An error bar hidden inside a bar is **mirrored and flagged as assumed**. **Box/violin**: five numbers + mean marker (no outliers, no violin outline).
- **Axes**: log, **broken axes**, **axes on any side**, category axes. No dual y: the agent skips such charts and names them in `finish`. **Least-squares** fit per axis segment (colorbars keep tick to tick). **Map moves to the shared axis code.** No backward compatibility is needed (dev stage).
- **Polar angles**: calibrated from **two angle ticks**, which give the zero and the direction. Radar spokes are found and named. **Pie output**: percent, start/end angle, color, optional total → value. Default zero is 12 o'clock, clockwise, until angle ticks are placed.
- **Series names**: auto-named "Series n", renamed by the user. The agent reads legends itself.
- **Printed numbers** (bar labels, pie %) are a cross-check, like `check_printed`. Measured values stay the result.
- **PDF pages render at 2× the heatmap scale** while a Plot or Polar panel is active.
- **Out of scope (TODOs in docs)**: overlapping-marker blobs, exploded slices, hatched or gradient fills, 3D charts, dual y axes.
- **Agent**: chips Heatmaps / Plots / Polar on the Agent card, all on by default. The heatmap prompt **may change**; heatmap behaviour is measured again on the regression figures.
- **Priority**: shared axes → bars (→ box) → scatter/line → pie/donut → polar scatter/radar/rose → agent.
- **Testing**: synthetic figures with known truth first, then `example.pdf`. Real-run budget about **$10**.
- **Delivery**: a `charts` branch, in phases. Each phase passes `npm run check` and is checked in the preview. Commit only when the user says so. The user's uncommitted `extract.html` change (icon-only top-bar buttons) is theirs: ask before branching whether to commit it first.

## Data model (`src/types/chart.ts`, bump to schema v3, no migration code)
- `ToolKind` and `KINDS` get `'plot' | 'polar'`. Every `Panel` gains `plot: PlotSettings` and `polar: PolarSettings` (createPanel convention). serialize/parse/`rescalePanel`/`isEmptyPanel` (`workspace/panels.ts:12`) cover them.
- **Shared axis** `ChartAxis { ticks: AxisTick[]; scale: 'linear'|'log10'|'category'; side: 'bottom'|'top'|'left'|'right'; breaks: {id,t0,t1}[] }`. **Map's `map.x/y` become `ChartAxis`**, so Map gains sides and breaks.
- **Series** `{id, name, rgb, marker, hollow, line, ignored: Point[]}`. `ignored` holds tombstones: deleted auto elements that re-detection must not bring back. `Category {id, t, name}`.
- **Elements** are stored as page geometry with `src: 'auto'|'user'`, and values are derived:
  - `ChartPoint {seriesId, x, y, categoryId, err:{x:{lo,hi}, y:{lo,hi}}, assumed?}`
  - `ChartBar {seriesId, categoryId, a0, a1, base, end, err, printed}`
  - `ChartBox {q:[5], mean}`
  - `ChartLine {path}`
- `PlotSettings {kind, orientation, stacked, x, y, categories, series, points, bars, boxes, lines, sampling:{mode:'px'|'step', px, step}, exclude: Box[], errorLabel}`.
- `PolarSettings {kind, center, radial:{scale, ticks}, angleTicks, zero, clockwise, angleUnit, spokes, rings:{r0,r1,total,names}[], slices:{ringId,a0,a1,rgb,printed}[], series, points, lines, radar, rose, exclude}`.
- `computeResult` only maps the stored geometry through the axes. It reads no pixels and needs no cache. **Detection is an explicit, undoable action** that commits geometry. Re-detection replaces only `'auto'` elements and keeps anything near a `'user'` element or a tombstone (`mergeDetection` in a pure `model.ts`).

## Pure code (each file with `*.test.ts` next to it)
**Shared axes**
- `src/core/axis.ts`: `axisSegments`, `axisProblem`, `axisValueFn` (least squares per break segment, in log10 for log axes; NaN inside a break), `axisPosFn` (the inverse), `axisMisfit` (moved from `agent/decide/ticks.ts` `tickMisfit`), `fillTickValues` (fills evenly spaced marks from two typed values).
- `src/core/axis-frame.ts`: `sideEdgePoint` / `onSideEdge` / `sidePos`. They generalize `map/field/coords.ts` `axisEdgePoint` / `onAxisEdge` / `axisT`, which are then replaced.

**Locating** (`src/core/chart/`; reuses `core/locate` `lineTools`, `background`, `stroke`, `differsAt`, `components` / `componentsOf`, `fitFrame`)
- `axis-lines.ts`: `findAxisLines(img, roughBox)` finds rows or columns with `share(strong) ≥ 0.6` near each edge and snaps the plot area. `findAxisTickMarks` finds short dark runs in bands of 2–8 px on both sides of the line, with major/minor by length and an even-spacing check (`snapTick` is for colorbars, so it is not reused). `findAxisBreak` finds a gap in the axis line. `findAxisTickLabels` wraps `findTickLabels` for a thin axis box, keeping each rotated category label as one box.

**Element detection** (`src/core/chart/`)
- `colors.ts`: `findSeriesColors` clusters pure (non-antialiased) ink pixels in Lab with ΔE2000 < 6 and marks dark neutral clusters made of glyph-like components as `likelyText`. `seriesMask` covers the color plus its anti-aliased mixes with the background. `seriesFromClick`.
- `morph.ts`: `distanceTransform`, `fillHoles`, `douglasPeucker`.
- `markers.ts`: `detectMarkers`. The distance transform strips lines that pass through markers. `classifyMarker` sorts shapes (circle, square, diamond, triangle up/down, cross, plus) by fill ratio, centroid offset and axis-vs-diagonal mass, and tells hollow from filled. A component larger than 1.6× the median is flagged as a `blob` (TODO).
- `lines.ts`: `traceLines` (a column sweep with extrapolating tracks and gap joining), `traceFrom(seed)`, `lineStyle` (solid / dashed / dotted), `sampleLine`.
- `bars.ts`: `detectBars` through a `FrameReader` that swaps axes, so horizontal bars share the code. It handles filled and hollow (outlined) bars, the baseline, stacking, category gaps, and a single click with `barAt`. `error-bars.ts` `findErrorBar` walks a thin run and finds caps; it also searches inside a bar for a whisker of a different color. `boxes.ts` `detectBoxes`.
- `src/core/polar/circle.ts`: `refineCircle` (72 rays, Kåsa fit with outlier rejection) and `findRings`. `wedges.ts`: `detectWedges` (color runs on the mid-radius circle, so the angles add up to 2π) and `unwrapPolar` (a (θ, r) raster that the marker and line detectors then run on). `detectRose`, `detectRadar`.
- `src/core/printed.ts`: `comparePrinted(pairs, span, scale)`, taken out of `agent/decide/check.ts` `printedCheck`, which then wraps it.
- `detectKind(...)`: guesses scatter / line / bar / box (and pie / radar / … for polar) from what was found. The guess goes into the Chart card's *Kind*.

## App (tools, cards, results)
- **Registration** (the checklist from the exploration): ToolKind/KINDS, the ModeType/Handle/PanelResult unions, `pages/extract.ts` (setup, hash map, DEV exports), `extract.html` (nav, *How it works* `ol`s, section shells), `CARD_REGISTRY`, `settings.ts` (`MATCHING_DEFAULTS`, `HOTKEY_GROUPS` with an "Axes (Map, Plot)" group, `COLOR_ITEMS`), `matching-pane.tsx`, and an exhaustive `toResultJson` switch (no ROI fallback).
- **New `ToolHooks.hiddenSections`**: Plot hides `sec-colorbar`; Polar hides `sec-grid` and `sec-colorbar`. `sectionVisible` (`workspace/sections.ts`) reads it. The global grid/colorbar/tick hotkeys do nothing while their section is hidden.
- **New `ToolHooks.renderScale`** (2 for plot/polar): `source.ts` re-renders the page, and `rescalePanel` moves the panels.
- **Plot tool** (`src/extract/plot/`: `plot-tool.ts`, `model.ts`, `plot-result.ts`, `plot-overlay.ts`, `cards/`). It sets `plotArea: true`, so the Grid card becomes the Plot area card (reused as is). Modes: x/y ticks, category, pick series, point, bar, error bar, exclude, break. Handles: tick, point, bar end, error end, box line, category, path vertex. Hover shows axis values.
- **Polar tool** (`src/extract/polar/`, same layout). Modes: center (snapped with `refineCircle`), radius tick, angle tick, spoke, slice boundary, point, pick series.
- **Cards**:
  - **Axes**: `map/cards/axes-card.tsx` becomes the shared `src/extract/axes/axis-block.tsx`, used by Map and Plot, with Side, Scale, *Fill values*, *Add a break*, a misfit `Notice`, and a *Categories* disclosure for bars and boxes.
  - **Chart**: Kind, Orientation, Stacking, the **Detect** MainStep, a series chip list (Name, Marker, Line style), *Pick series color*, *Add points*, *Exclude area*, and Options (ΔE tolerance, gap bridging, line sampling, error-bar label).
  - **Polar axes**: center, radius ticks, angle ticks, Clockwise, unit, spokes.
  - **Results**: the standard layout. A new shared React `src/ui/data-table.tsx` (with `data-r`/`data-c` for `use-table-hover`) is added to docs/ui.md.
- **CSVs** (`project-files.ts` per-kind `xTable` → `csvText`/`tsvText`; `data/{base}_plot.csv`, `_long.csv`, `_dots.csv`, `_markers.csv`, `_polar.csv`):
  - Scatter: `series,index,x,y,x_lo,x_hi,y_lo,y_hi,assumed`.
  - Line: `x,S1,S2…` on a shared x grid.
  - Bar: category rows with value, lo, hi (+ segment and top when stacked), printed, n_dots.
  - Box: whisker_low, q1, median, q3, whisker_high, mean.
  - Pie: `ring,slice,name,percent,value,start_deg,end_deg,color,printed`.
  - Radar/rose: spokes × series.
- **UI words and hotkeys**: new docs/ui.md entries for Series, Category, Slice, Ring, Center, Error bar, Exclude area, Detect. New hotkey letters are proposed in phase 1 and listed in the Settings hotkey groups.

## Agent (after the app tools)
- **Multi-tool plumbing**:
  - `set_tool` enum; `add_panel {name, tool?, kind?}` (a `KIND_TOOL` map).
  - `ws.pagePanelsAll()` for `runner.drawPanels`, `cellBoxes` and `pageGrids`, so heatmap cells stay excluded on mixed pages.
  - `runPanels` filtered by `agent.kinds`; `panelStarted` per tool.
  - Guards so chart panels get no `confirm_grid_size` and no `detectGridSize`.
  - `AGENT_TOOLS = ['heatmap','plot','polar']`.
  - Kind chips on the Agent card.
  - The system prompt is composed per kind (`agentPrompt(kinds)`, `decisionPrompt(kinds)`); the first step lists every figure with its kind.
- **API actions** (`schema.ts` ACTIONS + `ActionArgsMap` + `api.ts` handler + an `agent-docs.ts` group + `LLM_ACTIONS`):
  - Plot: `set_chart_kind`, `set_plot_area` (snapped), `set_axis`, `add_axis_tick` (snapped to major marks), a generalized `set_tick_value` / `remove_tick`, `set_categories`, `detect_elements`, `rename_series`, `add_element` / `remove_element`, `check_chart`, `check_chart_printed`.
  - Polar: `set_polar_center`, `add_angle_tick`, `add_radius_tick`, `set_pie_total`.
- **Result JSON** in `src/agent/chart-json.ts`: numeric `values` per series as tuples. Names and colors sit beside `values`, so a rename keeps reviews valid. `get_results` is limited to 50 tuples per series for the LLM. `panelSnapshot` gets `plot` / `polar` blocks. New typed question: `confirm_series_count`.
- **Decision mode**:
  - Jev answers boxes only: `present` + plot area on the page, then a tighter area + legend box on the crop. Both requests are prefetched per turn.
  - Code snaps axes and finds tick marks, numbered tick-label boxes, legend entries (`findLegendEntries`, `matchLegend`) and elements.
  - The LLM reads values and names through `locate_chart`, `set_axis_ticks {mark|t, value}` (auto scale), `set_categories`, `name_series {legend n → name}`, `correct_chart` (the only way to override a detection, like `correct_grid_size`), `check_chart`, `check_chart_printed` and `ask`.
- **Self-check** `src/agent/chart-check.ts` `chartCheck`. It fails on tick misfit > 3%, < 2 ticks, non-positive values on a log axis, a bar baseline off 0 by > 2% of the range, > 10% of ink unassigned, series count ≠ legend entries, a stacked segment that does not add up, box order (min ≤ q1 ≤ median ≤ q3 ≤ max), a pie ring that does not sum to 100 ± 0.5, spokes ≠ names, or a poor circle fit. Overlays sent to the LLM: calibration (frame, ticks with values, numbered boxes, elements per series) and reconstruction (elements redrawn through the axes). The prompt says the reconstruction cannot catch a misread tick value.

## Progress
Keep this file current as phases land: mark each phase done in the table below and record decisions made during the work, so it stays the reference to check back against.

- [x] Phase 0 · [x] 1 · [x] 2 and 2b (detection, removed again in the redesign above) · [x] Plot redesign (manual) · [ ] 3 · [ ] 4 · [ ] 5 · [ ] 6 · [ ] 7 · [ ] 8

Done so far (2026-11-10):
- Phase 0: types and schema v3, registration, `hiddenSections`, `minRenderScale` (6×, capped by the browser's 16 M px canvas: ~5.8× for a letter page), history rescaled on re-render, chart CSV tables (`project/chart-files.ts`), result JSON (`agent/chart-json.ts`), fixtures (`npm run fixtures` → `src/testing/fixtures/charts/`, 23 charts + 4 pages, truth JSON; README there).
- Phase 1: `core/axis.ts`, `core/axis-frame.ts`, `core/chart/axis-lines.ts`; `extract/axes/` (`chart-axis.ts` values, `axis-edit.ts` the on-image editor shared by Map and Plot, `axes-card.tsx` the shared Axes card with Side, Scale, Fill values, misfit notice and Axis breaks); Map moved onto it; Plot tool with snapped ticks, manual points, series by picked color, exclude areas, selection and Delete (tombstones), hover readout, Chart and Results cards (`src/ui/data-table.tsx`). Checked in the browser on `scatter-3series.png`: a hand-placed point reads x 3.594 (truth 3.593).
- Phase 2 and 2b: `extract/plot/detect.ts` wires colors, bars, error bars, dots and boxes into *Detect* (the kind and orientation guessed on an empty panel); `src/testing/png.ts` reads the fixtures in vitest. `detect.test.ts` passes on all 6 bar fixtures (simple, grouped with hidden lower errors, stacked, horizontal, log, hollow) and both box fixtures: kind, orientation, categories, series, every bar's top, base and error ends within 0.5% of the axis range, the assumed flags, dot counts, the five numbers and the mean. Editing on the image: a selected bar shows handles for its end and error ends, a box for its lines and mean, a point for its error ends (`elementHandles` / `dragHandle` in `model.ts`). Printed numbers: a *Printed* field for the selected bar, and a Results notice when it differs from the measured value by more than 3% of the axis range (`printedMisfits`). Checked in the browser on `bar-grouped.png`: ticks snap to exactly 0% and 100%, Detect finds the 12 bars (values as in the truth, base exactly 0), dragging a bar end moves its mirrored error end with it, undo restores it.
- Real figure, example.pdf p7 h (Prism, 5.83 px/pt; crop `example-p7h.png` in the chart fixtures, test in `detect.test.ts`): 4 bars, 1 series, 4 categories, tops within 0.04 of the outlines' middles (axis 0–40), C-a16-Q's and C-a16's error bars, 5 dots on each of PBS and C-a16-Q; the red and pink dot heaps are flagged. PBS's and DLin's error bars are not found (their stems lie under dots of their own color), and none is better than a wrong one. Detect on this panel: ~300 ms (was ~800 ms).
- Detectors written by subagents, not yet wired into the tools: markers, lines, kind (`core/chart/`); `core/polar/` angles, circle, wedges, unwrap. `line-markers.png` (markers with error bars on dashed and dotted lines of their color) is still weak in the line tracer: markers and error bars should be taken out of the mask before tracing.

Decisions taken during the work:
- Axis ticks use one mode pair for Map and Plot (`AxisModeType` 'xtick' / 'ytick'); hotkey ids stay per tool (`xtick` for Map, `plotXtick` for Plot) because a hotkey has one tool.
- Map axes are least squares now (were tick to tick); with two ticks nothing changes.
- `axisMisfit` is leave-one-out: a badly misread label pulls a fit through all ticks towards itself and the largest residual lands on a correct tick.
- Breaks are typed in % across the plot area in the Axes card's *Axis breaks* disclosure (drawn as // on the edge); no break mode on the image.
- Choosing Bar or Box makes the axis across the bars a category axis.
- Pixel convention: chart geometry, the viewer, the fixtures' truth, `chart-paint.ts`, `core/chart/frame.ts` and `core/polar/*` have page pixel i cover [i, i + 1) (its middle at i + 0.5). `readPixel` and `core/chart/axis-lines.ts` put a pixel's middle at i, so the Plot tool passes axis lines in 0.5 lower and takes tick marks back 0.5 higher (`MARK_SHIFT` in plot-tool.ts).
- Kind guess on an empty panel: the calibrated axis gives the orientation (only one of x and y calibrated: it is the value axis); bars and boxes are both tried and the better fit wins (`fitScore`: bars on one shared baseline, or on another bar when Stacked is on; boxes with both whiskers and a median inside). Taking the first kind that found anything read box charts as bars.
- A bar's base within 3 px of the plot area's value-axis edge is on the axis (filled bars stop at the axis line's near edge, half its width short). Values within 1e-9 of the ticks' span of 0 read 0 (least-squares rounding).
- Dots in the outline ink (black dots on black-outlined bars) are found in its solid pixels at least 2 px deep, grown back by 3 px: outlines, stems and caps are never that thick. Dots closer than 1.2 radii are one (a dot on a stem gives two peaks).
- Error bars: a cap with one stem row, or none (a cap lying on the bar's end), counts; a run of the stem's color thicker than 3 rows with the stem going on past it is a dot on the stem, crossed.
- Box means: a '+' cut by the median is measured from its extent; one crossing a box edge from its widest rows (the arm).
- Default category names ("Category 2") are not drawn on the image: they would cover the figure's labels, which the user reads to name them. On a y axis the Axes card's Position % counts from the top (as in the Map tool).
- The agent API's `set_grid` does not count rows and columns for a plot-area tool.
- Detection scale: the detectors are tuned for lines of about 2 px. Detect measures the plot area's axis line width and, above 2.5 px, averages the area down by a whole factor to about 2 px, then maps the result back (`working-scale.ts`; a PDF's render scale stands in when no axis line is found). Taking the render scale even when the axes are hairlines made p7 h worse (thick outlines and dots ran into each other), so figures whose outlines are much thicker than their axes are read at full size, with these rules scaled to the outline:
  - Bar edges: an outline on the sides up to 15% of the bar's width is taken (its middle is the edge). An outline thicker than 3 px gives the ends too: walk out of the fill through anything but page and step back half the outline from where the page starts, using the innermost fifth of the columns (dots and whiskers on top only push it out; an error bar's lower cap inside the bar cuts the fill short).
  - The same bar in two series masks (grays 128 and 160 are within the mask tolerance of each other) goes to the mask whose color is nearest the bar's fill.
  - Evenly spaced single bars whose colors do not repeat in a cycle are a category each (Prism colors each category, two can share a gray); one color per category is then one series.
  - Dots in the outline ink must be deeper than half a thick outline. Square markers at least 12 px wide count as lone dots, and a series whose dots all touch borrows the dot size of another series.
  - An error bar's stem may start up to half the outline plus a dot's width past the bar's end. A flat run of more than 3 rows rules out a cap with no stem (a dot's last rows had passed for one).
- `seriesMask` and `findSeriesColors` share the last area read (same image object, box and exclusions): reading the area cost as much as a mask.

## Phases (branch `charts`)
| # | Delivers | Checks |
|---|---|---|
| 0 | Scaffolding: types and schema v3, registration everywhere, `hiddenSections`, `renderScale`, `toResultJson` fix. `src/testing/chart-paint.ts` (anti-aliased rects, markers, dashed lines, wedges, axes; for unit tests). `scripts/make-charts.mjs` (`npm run fixtures`) draws charts **with real text** on a canvas in headless Chrome (playwright-core, as `scripts/perf/run.mjs` does) and writes PNG + truth JSON to `src/testing/fixtures/charts/`. | round trip; sections; check |
| 1 | Shared axes (`core/axis*.ts`, `axis-lines.ts`), Map moved onto them, Plot skeleton (plot area snap, Axes card, hover readout, manual points, Results + CSV) | axis tests (log, break, inverse, misfit, sides); Map tests updated; preview on fixtures and an `example.pdf` p7 y axis |
| 2 | Bars: colors, bars, error bars (mirrored and flagged), dots, categories, grouped/stacked/horizontal, editing, tombstones, printed check, `detectKind` | fixtures; `example.pdf` p3 m/p (log), p5 e, p7 c–e, g–i |
| 2b | Box plots | box fixtures (filled, hollow, mean) |
| 3 | Scatter/line: marker shapes, hollow, line tracing and styles, sampling, x/y error bars | 3-series fixtures; `example.pdf` p5 d, k, p7 f, j |
| 4 | Polar tool: pie, donut, nested rings, total, slice names, printed % | pie and donut fixtures |
| 5 | Polar scatter/line, radar, rose | fixtures |
| 6 | Agent: plumbing, API actions, JSON, snapshot, agent-only prompt and overlays | mocks; schema/api tests |
| 7 | Agent decision mode: Jev questions, tools, legend matching, `chartCheck` | simulated-Jev harness (truth boxes ±20 px page / ±5 px crop) on fixtures |
| 8 | Real runs and docs: README, usage.md (Plot and Polar sections, zip layout, TODO list), index.html cards, CLAUDE.md, `npm run docs` | the ~$10 run plan below |

**Parallel work (subagents in worktrees, new files only, after phases 0–1 fix the types and paint helpers):**
- A: `bars.ts`, `error-bars.ts`, `boxes.ts`
- B: `colors.ts`, `morph.ts`, `markers.ts`, `lines.ts`
- C: `core/polar/*`
- D: the agent's multi-tool plumbing and the pure parts (`chart-check.ts`, `matchLegend`, the harness)

UI integration (tool files, cards, results) stays serial in the main worktree, because those files are shared. Each subagent runs `npm run check` before handing back, and an Opus review of each diff is done before merging.

## Verification
- **Unit**: every pure module, tested on painted images and fixtures with known truth. Targets: bar values within 0.5% of the axis range, marker centers within 1 px, pie angles within 0.5°, correct series and kind counts. Project round trip; `npm run docs` up to date.
- **Browser** (`figextract` preview): each phase's tool on the fixtures and the listed `example.pdf` panels, in light and dark, at the narrowest sidebar and with the keyboard (docs/ui.md checklist). Map regression: the example-jet.png axes and profiles.
- **Performance**: `npm run perf` stays within the docs/react.md budget. Measure the memory of the 2× render.
- **Agent**:
  - Mock SDK runs (no cost) for both modes.
  - Real runs, about $10 in all:
    - mock LLM + real Jev on the fixtures and 3 `example.pdf` pages (~$0.10)
    - decision mode with Sonnet on 4 fixture pages + 3 example pages (~$1.5)
    - agent only on 3 + 2 pages (~$3)
    - heatmap regression: example.pdf p5 in both modes, test-1 and test-10 (~$1.5)
    - the rest held back for fix-and-rerun
  - Stop a page that costs more than 2× its estimate. Log the results in CLAUDE.md Status.
- Before every commit: `npm run check`, and the secret grep from CLAUDE.md.
