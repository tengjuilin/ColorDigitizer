import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createPanel } from '@/core/project/project.ts';
import { mapMatrixCsv, mapMatrixTsv } from '@/modules/map/map-files.ts';
import type { MapField } from '@/shared/types/index.ts';

test('the map matrix CSV and TSV have the same layout', () => {
  const field = {
    rows: 2,
    cols: 2,
    xs: [0.5, 1.5],
    ys: [10, 20],
    values: new Float32Array([1, 2, 3, Number.NaN]),
    xName: 'x_µm',
    yName: 'y_µm',
  } as unknown as MapField;
  const panel = createPanel('map', 1, 'map');
  assert.equal(mapMatrixCsv(panel, field), 'y_µm\\x_µm,0.5,1.5\n10,1,2\n20,3,\n');
  assert.equal(mapMatrixTsv(panel, field), 'y_µm\\x_µm\t0.5\t1.5\n10\t1\t2\n20\t3\t');
});
