# Code audit, 2026-12-24

Findings of a read-through of all of `src/` and `scripts/` on branch `charts` (commit `0c4bfb5`). Delete an entry when its fix lands.

**Checked** says how each one was confirmed: *browser* = seen in Chrome; *script* = the real modules were run on an example, outside a browser; *read* = traced in the code only. The charts used are fixtures or painted images, not real figures.

The numbers are those of the first version. Fixed on 2026-12-25: all 11 of *Fix first* (1–11), all of *Money and secrets* (12–16) and all of *Medium* (17–34). 

## Low

The first list was fixed on 2026-12-25 too. Left, or found on the way:

- A request already at the model when a run is stopped is still billed in full: OpenRouter cancels streamed requests only, and the app does not stream (OpenRouter docs).
- Grid counts on blurred figures with cells of 3–6 px: the half-pixel correction made counts better on every test set, but on blurred painted grids wrong counts taken without a question rose from 43 to 56 of 1584 (sharp ones fell from 98 to 68, real panels from 87 to 61 of 1350). `detectGridSize` can still return 2 when the true count is even and large (36 rows of 5 px) (script).
- Undoing Pie → Polar scatter while *Add points* is on leaves a pie on which clicks add points that are not shown (read).

## Tooling

- `npm audit`: Vite 8.3.5 has a critical advisory (GHSA-p4f5-76q4-ffq7, remote code execution through a dev server open to the network; ours listens on 127.0.0.1 only), fixed in 8.3.7. parse5 (tests only, through jsdom) has a high one, fixed by `npm audit fix`.
- No unit test covers `source.ts`, `panels.ts` or the pointer handlers of the tools. The e2e tests cross most of them.

## Read and found sound

The API key (not in project zips, logs or the DOM; in the settings export only when ticked), CSV quoting, no way for file or model text to run as HTML, step and retry limits, pie boundaries and percent totals, ROI areas and units, map binning, project fields of all five tools over save and reopen, settings import limits, hotkeys while typing.
