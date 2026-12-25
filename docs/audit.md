# Code audit, 2026-12-24

Findings of a read-through of all of `src/` and `scripts/` on branch `charts` (commit `0c4bfb5`). Delete an entry when its fix lands.

**Checked** says how each one was confirmed: *browser* = seen in Chrome; *script* = the real modules were run on an example, outside a browser; *read* = traced in the code only. The charts used are fixtures or painted images, not real figures.

The numbers are those of the first version. Fixed on 2026-12-25: all 11 of *Fix first* (1–11), all of *Money and secrets* (12–16) and all of *Medium* (17–34). Only low-priority ones are left.

## Low

- Found while fixing 1–11: a plot axis calibrated by the agent from three ticks or more keeps only two in a project zip (`project/chart-project.ts`, `readPlotAxis`), so a misread tick no longer shows after reopening, and values can shift a little (read).
- Found while fixing 1–11: `axisMisfit` can name the wrong tick of a short axis (0, 40, 160, 120: it blames 120). The problem is still reported (script).
- Found while fixing 1–11: `detectGridSize` and `fitCellCounts` read half a pixel off, like 3 did. Correcting it helped 4 px cells (11 to 64 of 80 right) but broke three tests on ordinary grids, so it was left (script).
- Left of 26: *divided by max / mean* still counts the samples in the gap of an axis break, and the profile CSV lists them without a coordinate (read).
- Left of 13 and 16: *Read labels with AI* still has no *Stop*; a failing server now ends it after about 30 s, but one that never answers keeps it waiting (read). A request already at the model when a run is stopped is still billed in full: OpenRouter cancels streamed requests only, and the app does not stream (OpenRouter docs).
- Changing the resolution during an agent run, or opening the Plot or Polar tool on a PDF for the first time, re-renders the page, so coordinates the model read before are off (read).
- Axes whose values are around 1e-18 or less can be refused with "Ticks must have different values" (`core/axis.ts:68`; script).
- *Fill values* can write −5.55e-17 for 0 (`core/axis.ts:161`; script).
- Heatmap: the summary counts a flagged cell that is also clamped as not flagged (`heatmap/results-table.ts:36`; script).
- Undo across a tool and a page selects the wrong panel (`workspace/history.ts:26`; script).
- Saving and reopening turns the default labels `R1…` into typed ones, so an untouched panel counts as used (`project/project.ts:234`; script).
- A second finger during a drag freezes the results until the next drag or Esc (`viewer.ts:180`; script, touch only).
- Accepting "Set rows to N" is undone by the next corner drag: `autoSize` stays on (`workspace/cards/grid-labels.tsx:29`; read).
- Switching Polar scatter to Pie keeps the selected point, and Delete removes it unseen (`polar-tool.ts:183`; read).
- ROI keeps every opened page image in memory (`roi-tool.ts:129`; read).
- Agent: "exclude" on a flagged cell can never be taken back (`api.ts:166`; script). `view_page` with `region: null` is refused, which costs a step (script). `set_axis_ticks` fails with more than 16 ticks (script). The badge says "Done" in green when a run was cut off (read). The page overview of "1, 40" shows pages 1–12 (read). The action log of one file is saved with the next (read).

## Tooling

- `npm run check` fails on a busy machine. The chart tests in `src/agent/decision-tools-chart.test.ts` take about 2 s each and Vitest stops a test after 5 s; at a load of about 14 on 8 cores, 8 tests timed out. All 576 pass with `npx vitest run --testTimeout=60000`. Fix: set `testTimeout` in `vite.config.ts`.
- `npm audit`: Vite 8.3.5 has a critical advisory (GHSA-p4f5-76q4-ffq7, remote code execution through a dev server open to the network; ours listens on 127.0.0.1 only), fixed in 8.3.7. parse5 (tests only, through jsdom) has a high one, fixed by `npm audit fix`.
- No unit test covers `runner.run`, `source.ts`, `history.ts`, `panels.ts` or the pointer handlers of the tools. The e2e tests now cross most of them.

## Read and found sound

The API key (not in project zips, logs or the DOM; in the settings export only when ticked), CSV quoting, no way for file or model text to run as HTML, step and retry limits, pie boundaries and percent totals, ROI areas and units, map binning, project fields of all five tools over save and reopen, settings import limits, hotkeys while typing.
