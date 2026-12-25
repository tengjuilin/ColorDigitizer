# Browser testing tips (Claude's built-in browser)

Tips for mocked and offline agent runs are in [src/agent/CLAUDE.md](../src/agent/CLAUDE.md).

- The Vite dev server reloads the page on save; after big changes check the code is live (e.g. `FigExtract.someFn.toString().includes(…)`, dev builds only). Check production behaviour on the `figextract-build` preview (it rebuilds on start).
- When the Browser pane is hidden, `requestAnimationFrame` is paused, so pdf.js page rendering (`open_url` of a PDF, `go_to_page`) stalls. Start the call without awaiting it, then take a `screenshot` (which advances frames) and poll.
- Resizing with `resize_window` fires no `resize` event and no media-query `change`: dispatch `window.dispatchEvent(new Event('resize'))` yourself. Scroll events are not delivered while the pane is hidden either (they run in rendering steps), so after setting `scrollTop` dispatch `new Event('scroll')` on the scroller; a screenshot advances frames but also fires `resize`.
- `javascript_tool` calls time out after 45 s. Start long agent runs with a click and poll in separate calls.
- Opening a file over an existing project calls `confirm()`; set `window.confirm = () => true` first.
- Synthetic test figure with known truth: draw a viridis grid on a canvas (e.g. cells from (237,143) to (887,663), colorbar at x 960–985, y 150–650, ticks 0/50/100), pass `canvas.toDataURL()` to `open_url`, and compare the agent's `set_grid` / `set_colorbar` against it.
