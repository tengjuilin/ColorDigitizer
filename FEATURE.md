# Feature plan: chart extraction (Plot and Polar tools)

Agreed with the user on 2026-11-10. Work happens on the `charts` branch (4 commits ahead of `main`, working tree clean as of the last commit, `1d3aec4`). Keep this file current: when a phase lands or a decision is taken, update the status and decisions below. Superseded design (automatic Plot detection) was removed from this file on 2026-11-10; it is in the git history of `FEATURE.md` (commit `1d3aec4` and earlier).

## Status

| Phase | State | What |
|---|---|---|
| 0 Scaffolding | done | Types and schema v3, registration everywhere, `hiddenSections`, `minRenderScale`, chart CSV tables, result JSON, fixtures |
| 1 Shared axes | done | `core/axis.ts`, `core/axis-frame.ts`, tick-mark finder, shared Axes card; Map moved onto it |
| 2, 2b, 3 Detection | **dropped** | Bar, box, marker and line detectors were built, then removed: automatic detection was unreliable on real figures |
| Plot redesign | done | Manual Plot tool (see below) |
| 4 Polar tool | **not started** | `polar-tool.ts` is a 23-line stub; no Polar cards, overlay, modes or hotkeys yet |
| 5 Polar scatter/line, radar, rose | not started | |
| 6 Agent plumbing | not started | `agent/chart-json.ts` exists (result JSON); nothing else |
| 7 Agent decision mode | not started | |
| 8 Real runs and docs | not started | README, usage.md, index.html, CLAUDE.md, `npm run docs` |

### What exists in the code
- **Types** `src/types/chart.ts` (schema v3): `ToolKind` has `plot` and `polar`; every `Panel` has `plot` and `polar` settings; shared `ChartAxis`.
- **Pure**: `core/axis.ts` (least-squares fit per break segment, log axes, inverse, leave-one-out `axisMisfit`, `fillTickValues`), `core/axis-frame.ts` (axes on any side), `core/chart/axis-lines.ts` (the tick-mark finder only, for snapping), `core/polar/` (`angles`, `circle`, `wedges`, `unwrap`: written and tested, **not wired into any tool**), `testing/chart-paint.ts`.
- **Plot** `src/extract/plot/`: `plot-tool.ts`, `plot-model.ts` (series, categories, grouping, results), cards `plot-axes-card.tsx`, `datasets-card.tsx`, `plot-results-card.tsx`.
- **Shared axes UI** `src/extract/axes/`: `axes-card.tsx` (Side, Scale, Fill values, misfit notice, Axis breaks), `axis-edit.ts` (on-image editor), `chart-axis.ts`, `axis-tick-focus.ts`. Used by Map (plot area, Map only) and Plot.
- **Polar** `src/extract/polar/`: `polar-tool.ts`, `polar-result.ts` (stubs).
- **Output**: `project/chart-files.ts` (CSV tables per kind), `agent/chart-json.ts`, shared `src/ui/data-table.tsx`.
- **Fixtures**: `npm run fixtures` → `src/testing/fixtures/charts/` (bars, boxes, scatter, lines, pies, donuts, polar scatter, radar, rose, an axis break, 4 pages; PNG + truth JSON; README there). Pie, donut, polar and radar fixtures are not used by any app test yet.
- **Renderer**: `minRenderScale` (6×, capped by the browser's 16 M px canvas: ~5.8× for a letter page); history is rescaled on re-render. (Replaces the earlier "2× render" plan.)

## Plot tool (manual; current design)

The user calibrates and places every point. There is no detection, no plot area (the Grid and Colorbar cards are hidden), no Chart card.

- **Workflow** (sidebar): Panels → **Axes** → **Datasets** → Results.
- **Plot type** (Axes card): *Bar or box* (one value axis; grouping bars and box plots allowed), *Scatter*, *Line* (x and y axes). It decides which axes the card shows.
- **Axes**: two **axis points** per axis, each a click on a labelled tick plus a typed value, and a scale (Linear, Log10). Values are read **axis-aligned** (along the page direction the two points lie apart in), so a bar top gives the same value wherever along it it is clicked. A bar plot's orientation follows from its value axis. Scatter and line need x and y points that run different ways. A third point starts the axis over; points can be dragged. A placed point starts at 0 (first) or 1 (second); when both keep these defaults, 0 goes to the low end (left, bottom). The card shows the two values on one row, low end first, with no remove button (user, 2026-11-10).
- **Snapping** (default on; off in Settings → Matching → Plot → *Snap axis points to tick marks*): a clicked or dragged axis point moves onto the nearest tick mark of an axis line within 8 screen px (`snapToAxisTick`). Alt places it as clicked.
- **Datasets**: a series has a name and a color (null: the Okabe–Ito palette by place; *Pick color* takes it from a click on a legend swatch or mark). *Add points* adds to the active series (the first point makes "Legend group 1"). Click selects, drag moves, Delete / Backspace or *Delete point* removes. Every element is a point in a series.
- **Bar and box plots**: a series has **one point per category**, its center value (bar top, mean, median), no replicates. Upper and lower error ends can be series of their own. Dots are not extracted. *Add points* on a category that already has a point of the active series moves that point (`sameGroupPoint`: within 0.4 of the category spacing from the series' nearest point, or 15 screen px while there is no spacing yet).
- **Categories** ("axes groups", grouped by position): there are as many as the series with the most points. Those full series' points in axis order are the categories; every other series is fitted onto their middles in order with one shared offset (`groupBySeries` / `alignSeries`). On vertical bars the legend order settles ambiguous offsets (a later series sits right of the full ones); horizontal bars have no rule, the smaller shift wins. A typed count in the Datasets card's Options that differs from the largest series falls back to optimal 1-D k-means. A series with two points in one category is a clash, named in a Results Notice. Categories are listed in the Datasets card with their point counts; the Axes card's hint gives the bar orientation and category count.
- **Results**: bar plots one row per point (category, series, value); the wide CSV has a row per category and a column per series (empty cell on a clash). Scatter and line: series, x, y (line sorted along x); the wide CSV pairs x and y columns per series. Agent JSON: `[category, value]` or `[x, y]` tuples per series.
- **Hotkeys** (Plot group): V value axis points, X / Y x and y points, A add points, P pick legend group color.
- **UI words**: in the Plot tool a series is a **legend group** ("Add legend group") and a category an **axes group**, in every user-facing text. Code, CSV headers and agent JSON keep `series` and `category`. Polar keeps "series".
- **Map**: keeps its plot area and the shared Axes card (Map only: categories and Plot-only options were taken out). Map axes are least squares now (were tick to tick; same with two ticks).

## Polar tool (to do)

Original decisions that still stand:
- **Kinds**: pie, donut incl. nested rings, polar scatter/line, radar, rose. One main kind per panel.
- **Angles**: calibrated from **two angle ticks**, which give the zero and the direction. Default zero is 12 o'clock, clockwise, until angle ticks are placed. Radar spokes are named.
- **Pie output**: percent, start/end angle, color, optional total → value (CSV: `ring,slice,name,percent,value,start_deg,end_deg,color,printed`). Radar/rose: spokes × series.
- **Printed numbers** (pie %) are a cross-check, never the result.
- The Polar tool hides the Grid and Colorbar cards. `PolarSettings` is in `types/chart.ts`; `polarPanelFiles` is in `chart-files.ts`.

**Open question for the user (decide before phase 4):** Plot went manual after automatic detection proved unreliable. Should Polar be manual too (click the center, radius ticks, angle ticks, slice boundaries / points, as in Plot), or keep the detectors in `core/polar/` (circle refinement, wedge runs, unwrap) for snapping and suggestions only? Recommended: manual first, with `refineCircle` snapping the center and `detectWedges` as an optional *suggest* step later. UI words for Polar (Series, Slice, Ring, Center) go in docs/ui.md with the work.

## Agent (to do, after the tools)

Decisions that stand: chips Heatmaps / Plots / Polar on the Agent card (all on by default); both modes (agent only and decision); the heatmap prompt may change and heatmap behaviour is re-measured on the regression figures; the agent skips charts with dual y axes and names them in `finish`; the agent reads legends and names itself.

**Needs rethinking because Plot is manual**: the old plan had code detect elements and the LLM only read values. Now the agent has to place the points. Proposed shape, to confirm with the user before phase 6:
- **API actions** (`schema.ts`, `api.ts`, `agent-docs.ts`, `LLM_ACTIONS`): `set_chart_kind`, `set_axis` / `add_axis_tick` (snapped to major tick marks), `add_series`, `add_point` / `move_point` / `remove_point`, `rename_series`, `set_categories`, `check_chart`; Polar: `set_polar_center`, `add_angle_tick`, `add_radius_tick`, slice or point actions.
- **Multi-tool plumbing**: `set_tool` enum; `add_panel {name, tool?, kind?}`; `ws.pagePanelsAll()` so heatmap cells stay excluded on mixed pages; `runPanels` filtered by `agent.kinds`; no `confirm_grid_size` / `detectGridSize` for chart panels; the system prompt composed per kind.
- **Result JSON**: `agent/chart-json.ts` (numeric `values` per series as tuples; names and colors beside `values`; `get_results` limited to 50 tuples per series for the LLM); `panelSnapshot` gets `plot` / `polar` blocks.
- **Decision mode**: Jev answers boxes only; code snaps axes and finds tick marks and tick-label boxes; the LLM reads tick values and names. How Jev would locate points (bar tops, markers) is open: the earlier finding that Jev's boxes are ~20 px on a page suggests the code, not Jev, must snap each point (to a bar end or marker), which needs a small snapper again.
- **Self-check** `agent/chart-check.ts`: tick misfit > 3%, fewer than 2 ticks per axis, non-positive values on a log axis, a bar baseline off 0 by > 2% of the range, series count ≠ legend entries, box order (min ≤ q1 ≤ median ≤ q3 ≤ max), a pie ring that does not sum to 100 ± 0.5, poor circle fit. The reconstruction overlay cannot catch a misread tick value (say so in the prompt).

## Testing and delivery
- **Unit**: every pure module, tested on painted images and the chart fixtures. Project round trip; `npm run docs` up to date.
- **Browser** (`figextract` preview): each tool on the fixtures and `example.pdf` panels (log-scale bars p3 m, p; line + error bars p5 d, e; volcano scatter p5 k; bars with dots p7 c–e, g–i; line plots p7 f, j), in light and dark, at the narrowest sidebar and with the keyboard (docs/ui.md checklist). Map regression: the example-jet.png axes and profiles. Last check done: Plot on `scatter-3series.png` (a hand-placed point reads x 3.594, truth 3.593) and bars on `bar-grouped.png`.
- **Performance**: `npm run perf` within the docs/react.md budget; measure memory of the high-scale render.
- **Agent real runs** (budget about $10, stop a page that costs more than 2× its estimate): mock LLM + real Jev first (~$0.10); decision mode with Sonnet on 4 fixture and 3 example pages (~$1.5); agent only on 5 pages (~$3); heatmap regression on example.pdf p5, test-1, test-10 (~$1.5); the rest held back. Log results in CLAUDE.md Status.
- **Delivery**: phases on the `charts` branch, each passing `npm run check` and checked in the preview. Commit only when the user says so. Before every commit: `npm run check` and the secret grep from CLAUDE.md.
- **Out of scope** (TODOs in docs): bubble size or color-by-colorbar, violin outlines, outliers, exploded slices, hatched or gradient fills, 3D charts, dual y axes, automatic detection of Plot elements.

## Decisions taken during the work (still in force)
- Settings → View (user, 2026-11-10): the zoom beside the pointer (magnification 2–32×, size 64–400 px, crosshair on or off) and the crosshair line width (1–5 px, the zoom's and the view's). The viewer reads them at draw time (`ViewerCallbacks.view`).
- Axis ticks use one mode pair for Map and Plot (`AxisModeType` `xtick` / `ytick`); hotkey ids stay per tool (`xtick` for Map, `plotXtick` for Plot) because a hotkey has one tool.
- `axisMisfit` is leave-one-out: a badly misread label pulls a least-squares fit towards itself, so the largest residual would otherwise land on a correct tick.
- Breaks are typed in % across the plot area (Axes card's *Axis breaks* disclosure, drawn as // on the edge); there is no break mode on the image.
- Choosing Bar or Box makes the axis across the bars a category axis. On a y axis the Position % counts from the top (as in Map).
- Pixel convention: chart geometry, the viewer, fixture truth, `chart-paint.ts` and `core/polar/*` have page pixel i cover [i, i + 1) (middle at i + 0.5). `readPixel` and `core/chart/axis-lines.ts` put a pixel's middle at i, so the Plot tool passes axis lines in 0.5 lower and takes tick marks back 0.5 higher (`MARK_SHIFT` in `plot-tool.ts`).
- Default category names are not drawn on the image (they would cover the figure's labels).
- The agent API's `set_grid` does not count rows and columns for a plot-area tool.
