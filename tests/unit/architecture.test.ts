// The layer rules of docs/architecture.md, checked on every import of src/. A failure lists the imports to change.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { test } from 'vitest';

// Code files of a folder, with paths from the repo root (vitest's working directory).
const codeFiles = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((f) => join(dir, f))
    .filter((f) => /\.tsx?$/.test(f));

const IMPORT = /(?:\bfrom|\bimport|\bimport\()\s*'((?:@\/|\.{1,2}\/)[^']+)'/g;

/** Every import between files of src/, as paths from the repo root. */
const imports = codeFiles('src').flatMap((from) =>
  [...readFileSync(from, 'utf8').matchAll(IMPORT)].map(([, spec]) => ({
    from,
    spec,
    to: spec.startsWith('@/') ? join('src', spec.slice(2)) : normalize(join(dirname(from), spec)),
  })),
);

/** The folder that is one unit: src/core/project, src/modules/plot, src/shared/ui; src for the entries. */
const unitOf = (path: string) => path.split('/').slice(0, -1).slice(0, 3).join('/');
const layerOf = (path: string) => path.split('/').slice(0, -1)[1] ?? 'entry';

const MAY_IMPORT: Record<string, string[]> = {
  shared: ['shared'],
  core: ['shared', 'core'],
  modules: ['shared', 'core', 'modules'],
  entry: ['shared', 'core', 'modules', 'entry'],
};

// Modules that may use other modules. The five tools use none, so each can change alone.
const MODULE_USES: Record<string, string[]> = {
  agent: ['plot', 'polar', 'roi'],
  settings: ['agent'],
  sidebar: ['agent'],
  // The scale bar is one card and one drawing mode for both tools.
  map: ['sidebar'],
  roi: ['sidebar'],
};

const show = (list: typeof imports) => list.map((i) => `${i.from} -> ${i.spec}`);

test('the import scan finds the code', () => {
  assert.ok(imports.length > 500, `only ${imports.length} imports found`);
  assert.deepEqual(show(imports.filter((i) => !existsSync(i.to))), []);
});

test('layers import downwards: entries -> modules -> core -> shared', () => {
  assert.deepEqual(show(imports.filter((i) => !MAY_IMPORT[layerOf(i.from)]?.includes(layerOf(i.to)))), []);
});

test('a module uses only the modules listed for it', () => {
  const name = (path: string) => path.split('/')[2];
  const bad = imports.filter(
    (i) =>
      layerOf(i.from) === 'modules' &&
      layerOf(i.to) === 'modules' &&
      name(i.from) !== name(i.to) &&
      !MODULE_USES[name(i.from)]?.includes(name(i.to)),
  );
  assert.deepEqual(show(bad), []);
});

test('the pixel code (core/imaging) uses nothing but shared types', () => {
  const bad = imports.filter(
    (i) => unitOf(i.from) === 'src/core/imaging' && !['src/core/imaging', 'src/shared/types'].includes(unitOf(i.to)),
  );
  assert.deepEqual(show(bad), []);
});

test('imports are relative within a unit and start with @/ across units', () => {
  const bad = imports.filter((i) => (unitOf(i.from) === unitOf(i.to)) === i.spec.startsWith('@/'));
  assert.deepEqual(show(bad), []);
});

test('tests live in tests/, not in src/', () => {
  assert.deepEqual(
    codeFiles('src').filter((f) => /\.(test|spec)\.tsx?$/.test(f)),
    [],
  );
});
