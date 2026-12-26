# Architecture

Where code lives, what may import what, and where new code goes. `tests/unit/architecture.test.ts` checks the import rules, so `npm run check` fails when one is broken.

## Layout

```
src/
  extract.ts            entry of extract.html: builds the workspace, sets up every tool
  landing.ts            entry of index.html
  mount-cards.tsx       which React card fills which sidebar section
  core/                 what every tool runs on
    imaging/            pixel code (pure): grid, colorbar, axes, chart, polar, locate
    project/            the project model, project.json and the project zip (pure)
    workspace/          the live page: files, pages, viewer, modes, undo, hotkeys, overlay
    react/              hooks that connect cards to the workspace
  modules/              one folder per feature
    heatmap/ roi/ map/ plot/ polar/    the five tools
    agent/              the LLM agents and the agent API (has its own CLAUDE.md)
    settings/           the Settings dialog
    sidebar/            cards several tools show: Panels, Grid, Colorbar, Scale
  shared/               no knowledge of the app's features
    ui/                 React components of the UI standard
    types/              domain types, imported from types/index.ts
    settings/           settings model, defaults and storage (pure)
    styles/ constants/ utils/
tests/
  unit/                 mirrors src/ (and scripts/): src/core/imaging/grid.ts → tests/unit/core/imaging/grid.test.ts
  integration/          several units together, or the contract with the colormeris package
  e2e/                  Playwright, on the production build
  fixtures/             figures with known truth; real/ holds real figures (git-ignored)
  helpers/              painters, fixture loaders and fake workspaces
  tmp/                  scratch probes (git-ignored)
scripts/                generators, the OpenRouter proxy, perf
docs/                   guides; agent.md is generated
```

## Import rules

- Layers import downwards only: entries → `modules` → `core` → `shared`.
- `core/imaging` imports only `shared/types`.
- The tools do not import each other. The few allowed uses between modules are in `MODULE_USES` in the architecture test (for example, `agent` uses the pure files of `plot` and `polar`). Extend that list only when the use is really wanted.
- Within a unit (`src/core/project`, `src/modules/plot`, …) imports are relative. Across units they start with `@/`, which is `src/`. Tests use `@/` and `@tests/`.
- When `core` needs something from a module, the module hands it in: a tool registers `ToolHooks` with `ws.addTool`, and `extract.ts` passes `mountCards` to `createWorkspace`.

## A tool module

| File | Holds |
| --- | --- |
| `<tool>-tool.ts` | Setup: registers the `ToolHooks`, modes and overlay |
| `<tool>-files.ts` | Tables, CSVs and the files in the project zip (pure) |
| `<tool>-model.ts`, `<tool>-edit.ts`, others | Calculations and edits (pure) |
| `cards/` | The tool's React cards |

## Where does new code go?

| Change | Place |
| --- | --- |
| A new way to find something in the pixels | `src/core/imaging/` |
| A field saved with the project | type in `src/shared/types/project.ts`; reading and writing in `src/core/project/` |
| A CSV column of one tool | `src/modules/<tool>/<tool>-files.ts` |
| A card of one tool | `src/modules/<tool>/cards/`, then `src/mount-cards.tsx` and a section in `extract.html` |
| A card several tools show | `src/modules/sidebar/` |
| A setting | `src/shared/settings/settings.ts`, its pane in `src/modules/settings/` |
| A button, field or layout piece | `src/shared/ui/` |
| A helper two modules need | `src/shared/utils/`, or `src/core/` when it needs the project or workspace |
