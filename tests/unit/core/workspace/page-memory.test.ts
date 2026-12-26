import assert from 'node:assert/strict';
import { test } from 'vitest';
import { pagesToDrop } from '@/core/workspace/page-memory.ts';

test('the pages shown last stay, older ones are dropped', () => {
  assert.deepEqual(pagesToDrop([1, 2, 3], new Set(), 3), []);
  assert.deepEqual(pagesToDrop([4, 1, 2, 3, 5], new Set(), 3), [4, 1]);
});

test('pages with panels stay however long ago they were shown', () => {
  assert.deepEqual(pagesToDrop([1, 2, 3, 4, 5], new Set([1, 5]), 3), [2]);
});
