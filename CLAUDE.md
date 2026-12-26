# ColorDigitizer

Static web app (tengjuilin.github.io/ColorDigitizer) that turns scientific figures back into numbers. `extract.html` has five tools: heatmap, ROI, map, plot and polar. Heatmap, plot and polar also have an LLM agent, with two modes: *Agent only* and *Agent decision* (a decision model, Jev, locates things; the app snaps and counts). The shared color code is the `colormeris` npm package.

## Read before you work on

| Area | Read |
| --- | --- |
| Where code goes, imports between folders | [docs/architecture.md](docs/architecture.md) |
| Any UI change | [docs/ui.md](docs/ui.md) (rules, wording, checklist) and [docs/react.md](docs/react.md) (store bridge, card pattern) |
| Agents, or the pixel finders in `src/core/imaging/` they use | [src/modules/agent/CLAUDE.md](src/modules/agent/CLAUDE.md) (design decisions, mock runs) |
| Types | [docs/typescript.md](docs/typescript.md) |
| Checking in the browser | [docs/testing.md](docs/testing.md) (hidden-pane and resize pitfalls) |
| What is done or open | [docs/status.md](docs/status.md); research plan in [docs/research.md](docs/research.md) |

## Commands

- `npm run check` (lint, types, tests) must pass before every commit.
- After changing an agent action, prompt or limit, run `npm run docs`; `docs/agent.md` is generated, never edit it by hand.
- Start servers with preview_start, not Bash. Configs: `colordigitizer` (8010), `colordigitizer-alt` (8012, when 8010 is taken), `colordigitizer-build` (production build, 8014), `openrouter-proxy` (8787).

## Secrets

- The user's OpenRouter key is in `.env` as `OPENROUTER_API_KEY`. `.env` and `.env.*` are git-ignored, and the key has never been committed.
- Never print, `cat` or echo `.env`. To see which variables it has, use `sed -E 's/=.*/=<redacted>/' .env`.
- Never type the key into the browser, a URL or a tool call. For real agent runs, start the `openrouter-proxy` preview and set the Agent card's *API base URL* to `http://localhost:8787/api/v1`, leaving the key field empty. The proxy (`scripts/openrouter-proxy.mjs`) adds the key itself and forwards only `/api/v1/` and `/api/alpha/decisions`. It refuses non-localhost Origins, `Origin: null` (sandboxed iframes), non-localhost Host headers (DNS rebinding) and requests of other websites without an Origin (an `<img>`); the rules are in `scripts/proxy-server.mjs`.
- Before every commit: `git diff --cached | grep -E "sk-or-[A-Za-z0-9]{20,}"` must print nothing.
- Real runs cost the user money: about $0.2–0.8 per page with Claude Sonnet 5.5. Use small `Max. steps` and a single page.

## Architecture rules

- `src/` has three layers: `core/` (pixel code, project, workspace), `modules/` (the five tools, agent, settings, sidebar cards) and `shared/` (ui, types, settings model, utils). Imports go downwards only, and tools do not import each other; `tests/unit/architecture.test.ts` checks this.
- Imports are relative within a unit (`src/modules/plot`) and start with `@/` across units.
- **Pure** files have no DOM and have unit tests in `tests/unit/`, at the same path as in `src/`. Each file or barrel starts with a comment saying what it holds: read that to find code.
- The cards, Agent card and Settings are React; the viewer, overlays, results tables, plots and strips stay imperative behind refs.
- `core/workspace/*.ts` files share the private context `w` (`WorkspaceContext`) and call each other through it at call time.
- Every Plot and Polar edit goes through `plot-edit.ts` / `polar-edit.ts`, shared by clicks, cards and the agent API, so they cannot drift.
- Overlays read colors at draw time with `ws.color(id)`.
- Big modules are barrels (`core/imaging/grid.ts` → `core/imaging/grid/`): import from the barrel.
- After updating `colormeris`, check `tests/integration/colormeris-golden.test.ts`.
- `window.colordigitizer` (agent API) exists in every build; `globalThis.ColorDigitizer` (pure modules, for the console) only in dev.

## Conventions

- Match the surrounding code: small functions, comments that explain *why*, existing naming. README and docs use short, plain sentences.
- Commit only when the user says "commit". Messages have a short title and a body explaining why, ending with `Co-Authored-By: <model name>`. Do not push unless asked.
- Formatting-only changes go in their own commit.
- Add a unit test for pure logic (`src/a/x.ts` → `tests/unit/a/x.test.ts`, Vitest with `node:assert/strict`); check browser behavior in the preview.

### UI standard

The full rules are in [docs/ui.md](docs/ui.md). The ones most often missed:

- Build cards only from `src/shared/ui/` components, and use the `:root` tokens in `base.css`, never hard-coded colors or sizes.
- No how-to text in the sidebar or Settings; guidance goes in tooltips or *How it works*.
- A change asked for in one tool applies to every tool that shares the card.
- When a case is not covered, ask the user, then add the answer to docs/ui.md.
