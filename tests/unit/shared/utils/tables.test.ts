import assert from 'node:assert/strict';
import { test } from 'vitest';
import { csvEscape, csvText, formatNumber, safeFileName, tsvText } from '@/shared/utils/tables.ts';

test('CSV helpers', () => {
  assert.equal(csvEscape('a,"b"'), '"a,""b"""');
  assert.equal(formatNumber(1 / 3), '0.333333');
  assert.equal(formatNumber(NaN), '');
  assert.equal(safeFileName(' Panel e / thiol '), 'Panel_e_thiol');
});

test('csvText quotes what needs it; tsvText keeps cells as they are and flattens tabs and line breaks', () => {
  const table = [
    ['a,b', 'say "hi"', 1],
    ['x\ty', 'two\nlines', null],
  ];
  assert.equal(csvText(table), '"a,b","say ""hi""",1\nx\ty,"two\nlines",\n');
  assert.equal(tsvText(table), 'a,b\tsay "hi"\t1\nx y\ttwo lines\t');
});
