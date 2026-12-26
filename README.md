# ColorDigitizer

ColorDigitizer is a set of static web pages that turn scientific figures back into numbers. Load a PDF, PNG or JPG, calibrate a colorbar or axes and read values out as CSV. Everything runs in the browser; nothing is uploaded except when you run an agent (page images and values go to OpenRouter and your chosen models).

- `index.html`: landing page.
- `extract.html`: five tools sharing the file, viewer and project zip: **Heatmap** (one value per grid cell), **ROI** (signal in regions, e.g. IVIS images), **Map** (near-continuous fields, value matrix and line profiles), **Plot** (bar, box, scatter and line plots) and **Polar** (pies, donuts, polar scatter plots). Switch with `#heatmap` / `#roi` / `#map` / `#plot` / `#polar`.

Live at [tengjuilin.github.io/figextract-agents](https://tengjuilin.github.io/figextract-agents/). The app was called FigExtract Agents until 2026-12-25, and the repository keeps that address. The project was split from Colormeris on 2026-11-10 (history before that is shared); the colormap viewer stayed there.

## Agents

The Heatmap, Plot and Polar tools each have an *Agent* card that extracts every chart of that tool on the chosen pages (the Plot card also picks which plot types). Enter an [OpenRouter](https://openrouter.ai/keys) key in *Settings → Agent*, or keep it out of the browser: put `OPENROUTER_API_KEY=…` in `.env`, run `npm run proxy` and set *API base URL* to `http://localhost:8787/api/v1`. Modes: **Agent only** (the LLM does everything; the app snaps its points) and **Agent decision** (the LLM describes charts and reads labels, a decision model locates them, the app finds the exact geometry). Checks below *Min. confidence* go to *Needs review*. Typed actions are exposed as `window.colordigitizer`: see [docs/agent.md](docs/agent.md).

## Development

Node 22.18+. TypeScript (strict) with Vite.

```bash
npm install
npm run dev       # http://localhost:8010
npm run check     # biome + tsc + vitest, before every commit
npm run build     # dist/ (npm run preview serves it)
npm run docs      # regenerate docs/agent.md after changing the agent
```

Docs: [docs/usage.md](docs/usage.md) (user manual), [docs/agent.md](docs/agent.md) (agent API, generated), [docs/research.md](docs/research.md), [docs/react.md](docs/react.md), [docs/ui.md](docs/ui.md) (UI and UX guide), [docs/typescript.md](docs/typescript.md), and [CLAUDE.md](CLAUDE.md) (conventions for coding agents), [docs/status.md](docs/status.md) (results and open issues). CI runs lint, typecheck, tests and build; `main` deploys to GitHub Pages.
