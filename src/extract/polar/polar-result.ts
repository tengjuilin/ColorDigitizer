// Polar tool, results (pure): what a polar panel still needs, and its values from the stored geometry (slices,
// points, radar vertices, rose wedges) through the angle and radial calibration. Reads no pixels.
import type { ErrorResult, Panel, PolarResult } from '../../types/index.ts';

export function polarProblem(panel: Panel): string | null {
  if (!panel.polar.center) return 'Place the center.';
  return null;
}

export function polarResult(panel: Panel): PolarResult | ErrorResult {
  const problem = polarProblem(panel);
  if (problem) return { error: problem };
  return { tool: 'polar', kind: panel.polar.kind, slices: [], points: [], axisProblems: [] };
}
