// The value axis of the profile plot: typed limits over the data's range.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { limitsNote, plotRange } from '@/modules/map/cards/plot-limits.ts';

test('plotRange takes the typed ends and the data for the others', () => {
  assert.deepEqual(plotRange([1, 9], { min: null, max: null }), [1, 9]);
  assert.deepEqual(plotRange([1, 9], { min: 0, max: null }), [0, 9]);
  assert.deepEqual(plotRange([1, 9], { min: 2, max: 5 }), [2, 5]);
  assert.deepEqual(plotRange([4, 4], { min: null, max: null }), [3.5, 4.5]);
});

test('plotRange never flips the axis', () => {
  assert.deepEqual(plotRange([1, 9], { min: 5, max: 2 }), [1, 9], 'a reversed pair is ignored');
  assert.deepEqual(plotRange([1, 9], { min: 20, max: null }), [20, 28]);
  assert.deepEqual(plotRange([1, 9], { min: null, max: -3 }), [-11, -3]);
  assert.deepEqual(plotRange([4, 4], { min: 4, max: null }), [4, 5]);
});

test('limitsNote names the ends', () => {
  assert.equal(limitsNote({ min: null, max: null }), 'auto');
  assert.equal(limitsNote({ min: 0, max: null }), '0 – auto');
  assert.equal(limitsNote({ min: 0, max: 1 }), '0 – 1');
  assert.equal(limitsNote({ min: 1, max: 0 }), 'auto');
});
