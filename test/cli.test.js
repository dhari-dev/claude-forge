import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from '../src/cli.js';
import { project, fake } from './_helpers.js';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'claude-forge.js');
const run = (args, env = {}) => {
  const home = mkdtempSync(join(tmpdir(), 'claude-forge-home-'));
  const r = spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...process.env, CLAUDE_FORGE_HOME: home, NO_COLOR: '1', ...env } });
  return { ...r, home, cleanup: () => rmSync(home, { recursive: true, force: true }) };
};

test('parseArgs', () => {
  const o = parseArgs(['dir', '--json', '--strict', '--ignore', 'a/**,b', '--ignore=c', '--only=ship-check']);
  assert.equal(o.dir, 'dir');
  assert.ok(o.json && o.strict);
  assert.deepEqual(o.ignore, ['a/**', 'b', 'c']);
  assert.deepEqual(o.only, ['ship-check']);
  assert.throws(() => parseArgs(['--nope']), /Unknown option/);
  assert.throws(() => parseArgs(['--ignore']), /needs a value/);
  assert.throws(() => parseArgs(['--only', 'x']), /Unknown check/);
  assert.throws(() => parseArgs(['a', 'b']), /Only one directory/);
});

test('exit 1 with a secret, JSON stays redacted; --ignore clears it', (t) => {
  const key = fake.anthropic();
  const p = project({ 'leak.js': `const k = "${key}";\n` });
  t.after(p.cleanup);
  const r = run([p.root, '--json', '--only', 'diff-shield']);
  t.after(r.cleanup);
  assert.equal(r.status, 1, r.stderr);
  assert.ok(!r.stdout.includes(key), 'secret printed');
  const report = JSON.parse(r.stdout);
  assert.equal(report.ok, false);
  assert.equal(report.summary.errors, 1);
  const r2 = run([p.root, '--json', '--only', 'diff-shield', '--ignore', 'leak.js']);
  t.after(r2.cleanup);
  assert.equal(r2.status, 0);
});

test('--strict turns warnings into failure; text output works', (t) => {
  const p = project({ 'x.txt': 'x' });
  t.after(p.cleanup);
  const loose = run([p.root, '--only', 'ship-check']);
  const strict = run([p.root, '--only', 'ship-check', '--strict']);
  t.after(() => { loose.cleanup(); strict.cleanup(); });
  assert.equal(loose.status, 0);
  assert.equal(strict.status, 1);
  assert.match(strict.stdout, /Not ready/);
  assert.match(loose.stdout, /ship-check/);
});

test('usage errors exit 2', (t) => {
  const a = run(['--bogus']);
  const b = run([join(tmpdir(), 'claude-forge-does-not-exist-xyz')]);
  t.after(() => { a.cleanup(); b.cleanup(); });
  assert.equal(a.status, 2);
  assert.match(a.stderr, /Unknown option/);
  assert.equal(b.status, 2);
  assert.match(b.stderr, /not a directory/);
});

test('--help and --version', (t) => {
  const h = run(['--help']);
  const v = run(['-v']);
  t.after(() => { h.cleanup(); v.cleanup(); });
  assert.equal(h.status, 0);
  assert.match(h.stdout, /--install-skill/);
  assert.match(v.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test('--install-skill installs, is idempotent, backs up an edited copy', (t) => {
  const first = run(['--install-skill']);
  t.after(first.cleanup);
  assert.equal(first.status, 0, first.stderr);
  const dest = join(first.home, '.claude', 'skills', 'claude-forge', 'SKILL.md');
  assert.ok(existsSync(dest));
  const again = run(['--install-skill', '--json'], { CLAUDE_FORGE_HOME: first.home });
  assert.equal(JSON.parse(again.stdout).status, 'unchanged');
  writeFileSync(dest, 'edited');
  const upd = run(['--install-skill', '--json'], { CLAUDE_FORGE_HOME: first.home });
  assert.equal(JSON.parse(upd.stdout).status, 'updated');
  assert.equal(readFileSync(JSON.parse(upd.stdout).backup, 'utf8'), 'edited');
  assert.match(readFileSync(dest, 'utf8'), /^---\nname: claude-forge/);
});

test('reads ~/.claude/CLAUDE.md unless --no-global', (t) => {
  const p = project({ 'CLAUDE.md': '- Use npm for every install step\n' });
  t.after(p.cleanup);
  const home = mkdtempSync(join(tmpdir(), 'claude-forge-home-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, '.claude'));
  writeFileSync(join(home, '.claude', 'CLAUDE.md'), '- Use pnpm for every install step\n');
  const withGlobal = run([p.root, '--json', '--only', 'rule-conflict'], { CLAUDE_FORGE_HOME: home });
  const noGlobal = run([p.root, '--json', '--only', 'rule-conflict', '--no-global'], { CLAUDE_FORGE_HOME: home });
  assert.equal(JSON.parse(withGlobal.stdout).summary.warnings, 1);
  assert.equal(JSON.parse(noGlobal.stdout).summary.warnings, 0);
});
