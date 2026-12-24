import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileGlob, makeIgnore, walk, readTextFile, splitLines } from '../src/fs-utils.js';
import { project } from './_helpers.js';

test('compileGlob', () => {
  assert.ok(compileGlob('*.log').test('a.log'));
  assert.ok(!compileGlob('*.log').test('dir/a.log'));
  assert.ok(compileGlob('fixtures/**').test('fixtures/a/b.js'));
  assert.ok(compileGlob('**/*.md').test('a/b/c.md'));
  assert.ok(compileGlob('**/*.md').test('c.md'));
  assert.ok(compileGlob('a?c').test('abc'));
  assert.ok(!compileGlob('a.c').test('abc'), 'dots are literal');
  assert.ok(compileGlob('x/**/**/y').test('x/y'));
  assert.ok(!compileGlob('*.log').test('a.txt'));
});

test('makeIgnore: bare names match any segment, slashes anchor, Windows separators work', () => {
  const ig = makeIgnore(['node_modules', 'docs/generated', '*.log', 'fixtures\\**', '']);
  assert.ok(ig('node_modules'));
  assert.ok(ig('packages/a/node_modules/x/index.js'));
  assert.ok(ig('docs/generated/api.md'));
  assert.ok(!ig('src/docs/generated/api.md'));
  assert.ok(ig('logs/today.log'));
  assert.ok(ig('fixtures/a/b.txt'));
  assert.ok(!ig('src/index.js'));
});

test('walk skips ignored dirs; readTextFile skips binary and strips BOM', (t) => {
  const p = project({ 'a.txt': '\uFEFFhello', 'node_modules/x.js': 'x', 'sub/b.md': 'b' });
  t.after(p.cleanup);
  writeFileSync(join(p.root, 'bin.dat'), Buffer.from([1, 0, 2]));
  const { files } = walk(p.root, makeIgnore(['node_modules']));
  assert.deepEqual(files, ['a.txt', 'bin.dat', 'sub/b.md']);
  assert.equal(readTextFile(join(p.root, 'a.txt')), 'hello');
  assert.equal(readTextFile(join(p.root, 'bin.dat')), null);
  assert.equal(readTextFile(join(p.root, 'missing.txt')), null);
});

test('splitLines handles CRLF and LF', () => {
  assert.deepEqual(splitLines('a\r\nb\nc'), ['a', 'b', 'c']);
});
