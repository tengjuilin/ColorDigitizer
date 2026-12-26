import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createPanel, createRoi } from '@/core/project/project.ts';
import { roiCsv, roiWideCsv, roiWideTsv } from '@/modules/roi/roi-files.ts';
import type { RoiResult, RoiRow, RoiStats } from '@/shared/types/index.ts';

const stats = (sum: number, extra: Partial<RoiStats> = {}): RoiStats => ({
  areaPx: 100,
  signalPx: 50,
  flaggedPx: 0,
  sum,
  mean: sum / 100,
  meanSignal: sum / 50,
  max: sum / 10,
  ...extra,
});

function roiScene() {
  const panel = createPanel('IVIS', 1, 'roi');
  panel.grid.rows = 1;
  panel.grid.cols = 2;
  panel.grid.colLabels = ['Mouse 1', 'Mouse 2'];
  const geom = { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.2 } as never;
  const liver = createRoi('ellipse', geom, { name: 'Liver' });
  const spleen = createRoi('rect', geom, { name: 'Spleen' });
  const bg = createRoi('rect', geom, { name: 'Background', replicate: false });
  panel.rois.push(liver, spleen, bg);
  const row = (roi: typeof liver, r: number | null, c: number | null, s: RoiStats): RoiRow => ({
    roi,
    row: r,
    col: c,
    outline: [],
    stats: s,
  });
  // Out of order on purpose: the table sorts boxes in reading order, the image row last.
  const result: RoiResult = {
    rows: [
      row(bg, null, null, stats(5)),
      row(liver, 0, 1, stats(2000)),
      row(liver, 0, 0, stats(1000)),
      row(spleen, 0, 0, stats(1 / 3)),
    ],
    pxArea: null,
    unit: null,
  };
  return { panel, result };
}

test('the ROI CSV is the table as shown: one row per box, one column per region, the chosen measurement', () => {
  const { panel, result } = roiScene();
  assert.equal(
    roiWideCsv(panel, result, 'sum'),
    'Total signal,Liver,Spleen,Background\nR1 Mouse 1,1000,0.333333,\nR1 Mouse 2,2000,,\nImage,,,5\n',
  );
  assert.equal(roiWideCsv(panel, result, 'max').split('\n')[1], 'R1 Mouse 1,100,0.0333333,');
  // A scaled measurement without a scale bar has no values.
  assert.equal(roiWideCsv(panel, result, 'area').split('\n')[1], 'R1 Mouse 1,,,');
  assert.equal(
    roiWideTsv(panel, result, 'sum'),
    'Total signal\tLiver\tSpleen\tBackground\nR1 Mouse 1\t1000\t0.333333\t\nR1 Mouse 2\t2000\t\t\nImage\t\t\t5',
  );
  // The long CSV keeps one line per region copy with every measurement.
  assert.equal(roiCsv([{ panel, result }]).trim().split('\n').length, 5);
});
