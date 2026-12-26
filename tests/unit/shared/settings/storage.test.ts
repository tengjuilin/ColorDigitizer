// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { beforeEach, test } from 'vitest';
import { readStored } from '@/shared/settings/storage.ts';

beforeEach(() => localStorage.clear());

test('a value saved under the old app name is moved, not copied', () => {
  localStorage.setItem('figextract.settings', 'old');
  assert.equal(readStored('colordigitizer.settings'), 'old');
  assert.equal(localStorage.getItem('colordigitizer.settings'), 'old');
  assert.equal(localStorage.getItem('figextract.settings'), null);
});

test('a value under the new name wins, and the old one is still removed', () => {
  localStorage.setItem('figextract.settings', 'old');
  localStorage.setItem('colordigitizer.settings', 'new');
  assert.equal(readStored('colordigitizer.settings'), 'new');
  assert.equal(localStorage.getItem('figextract.settings'), null);
});

test('nothing stored gives null', () => {
  assert.equal(readStored('colordigitizer.settings'), null);
  assert.equal(localStorage.length, 0);
});
