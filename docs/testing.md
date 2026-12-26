# Browser testing tips (Claude's built-in browser)

Tips for mocked and offline agent runs are in [src/modules/agent/CLAUDE.md](../src/modules/agent/CLAUDE.md).

- The Vite dev server reloads the page on save; after big changes check the code is live (e.g. `ColorDigitizer.someFn.toString().includes(…)`, dev builds only). Check production behaviour on the `colordigitizer-build` preview (it rebuilds on start).
- When the Browser pane is hidden, `requestAnimationFrame` is paused, so pdf.js page rendering (`open_url` of a PDF, `go_to_page`) stalls. Start the call without awaiting it, then take a `screenshot` (which advances frames) and poll.
- Resizing with `resize_window` fires no `resize` event and no media-query `change`: dispatch `window.dispatchEvent(new Event('resize'))` yourself. Scroll events are not delivered while the pane is hidden either (they run in rendering steps), so after setting `scrollTop` dispatch `new Event('scroll')` on the scroller; a screenshot advances frames but also fires `resize`.
- `javascript_tool` calls time out after 45 s. Start long agent runs with a click and poll in separate calls.
- Opening a file over an existing project calls `confirm()`; set `window.confirm = () => true` first.
- Synthetic test figure with known truth: draw a viridis grid on a canvas (e.g. cells from (237,143) to (887,663), colorbar at x 960–985, y 150–650, ticks 0/50/100), pass `canvas.toDataURL()` to `open_url`, and compare the agent's `set_grid` / `set_colorbar` against it.

# End-to-end tests

`npm run e2e` builds the app and drives it in the installed Google Chrome with mouse and keyboard (Playwright, `tests/e2e/`). It takes about a minute and is not part of `npm run check`; CI runs it as its own job. `npm run e2e -- plot` runs the specs whose path contains "plot"; add `--headed` to watch. `CHROME_PATH` picks another browser and `E2E_PORT` another port than 8018.

- Tests place clicks by page pixel (`app.click({x, y})`) and compare the downloaded CSVs with the truth of the fixtures in `tests/fixtures/`, so they check numbers, not only that the page works.
- The `app` fixture (`tests/e2e/app.ts`) fails a test that logs an error on the page or sends a request to another server. Agent tests answer for OpenRouter themselves (`tests/e2e/openrouter.ts`), so they never cost money.
- A known bug that is not fixed yet can have a test marked `test.fail` in `tests/e2e/known-bugs.spec.ts` (no such file now: none is open). When a fix makes one pass, Playwright reports "Expected to fail, but passed": remove the mark and move the test to its tool's spec.
- A failed test leaves a screenshot and a trace in `test-results/`; open the trace with `npx playwright show-trace <trace.zip>`.
