import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createPanel } from '@/core/project/project.ts';
import { panelFileBases, uniquePaths } from '@/core/project/project-zip.ts';

test('data files never share a path, ignoring case', () => {
  assert.deepEqual(panelFileBases([createPanel('Fig A'), createPanel('fig a'), createPanel('Fig A')]), [
    'Fig_A',
    'fig_a_2',
    'Fig_A_3',
  ]);
  const paths = ['data/Fig_2.csv', 'data/Fig_2_long.csv', 'data/Fig_2_long.csv', 'data/fig_2_LONG.csv', 'agent.v1/log'];
  assert.deepEqual(
    uniquePaths([...paths, 'agent.v1/log'].map((path) => ({ path, content: '' }))).map((f) => f.path),
    [...paths.slice(0, 2), 'data/Fig_2_long_2.csv', 'data/fig_2_LONG_3.csv', 'agent.v1/log', 'agent.v1/log_2'],
  );
});
