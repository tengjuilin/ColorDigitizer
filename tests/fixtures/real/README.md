# Real test figures

Figures taken from published papers. They have **no ground truth** and are
**git-ignored** (third-party material): everything in this folder except this
README stays out of the repo. Copy them in by hand.

Synthetic figures with known truth are in `../charts/` and `../calibration/` (tracked, made by
`npm run fixtures`). Unit tests use those; nothing here is read by a test.

| Folder           | Content                                                                      | Used for                                                                              |
| ---------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `heatmap/`       | `test-1..18.png`, real heatmap figures                                       | Manual and agent runs (Agent decision mode design, 2026-10-17)                        |
| `pie/`, `donut/` | `pie-1..15`, `donut-1..11` (PNG, JPEG, WebP, SVG), real pie and donut charts | Polar tool checks (2026-11-10): center fit, Detect slices against printed percentages |

Offline harnesses must decode these in the browser (`createImageBitmap` +
`getImageData`), not with PIL: Chrome color-manages PNGs, so pixels differ.
