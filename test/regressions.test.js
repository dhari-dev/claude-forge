// Regressions from the security/QA review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ruleConflict, { extractRules, findConflicts } from '../src/rule-conflict.js';
import dryRunGate from '../src/dry-run-gate.js';
import diffShield, { addedLines } from '../src/diff-shield.js';
import { findSecrets } from '../src/redact.js';
import { parseArgs } from '../src/cli.js';
import { project, ctxFor, fake } from './_helpers.js';

test('rule-conflict output never contains a token (underscore tokens, clipped lines)', (t) => {
  const gh = fake.github();
  const stripe = ['sk', 'live', 'Z'.repeat(30)].join('_');
  const ant = fake.anthropic();
  const p = project({
    'CLAUDE.md': `- Always use token ${gh} for ci deploys\n- Always pass ${stripe} to billing deploys\n- Always send the header with ${ant} on deploys\n`,
    'sub/CLAUDE.md': `- Never use token ${gh} for ci deploys\n- Never pass ${stripe} to billing deploys\n- Never send the header with ${ant} on deploys\n`,
  });
  t.after(p.cleanup);
  const out = JSON.stringify(ruleConflict.run(ctxFor(p.root)));
  assert.ok(out.includes('Conflicts with'));
  for (const body of [gh.slice(4), 'Z'.repeat(24), 'Q'.repeat(12)]) assert.ok(!out.includes(body), 'secret fragment leaked');
});

test('regexes stay fast on adversarial 1 MB lines (no ReDoS)', (t) => {
  const big = (s) => s.repeat(Math.ceil(1_000_000 / s.length));
  const p = project({ 'a.sh': `${`rm -${'r'.repeat(5000)}`}\n${big('curl ')}\n${big('Remove-Item ')}\n` });
  t.after(p.cleanup);
  const t0 = performance.now();
  dryRunGate.run(ctxFor(p.root));
  for (const line of [big('token'), big('apikey_'), big('a='), `rm -${'r'.repeat(50000)}`]) findSecrets(line);
  const ms = performance.now() - t0;
  assert.ok(ms < 3000, `took ${Math.round(ms)} ms`);
});

test('rule-conflict scales to 2000 rules', () => {
  const text = Array.from({ length: 2000 }, (_, i) => `- Always keep module${i} handler${i} tidy number${i}`).join('\n');
  const t0 = performance.now();
  findConflicts(extractRules('CLAUDE.md', text));
  assert.ok(performance.now() - t0 < 3000);
});

test('an added line starting with "++ " cannot hide later lines', () => {
  const diff = ['diff --git a/x b/x', '--- /dev/null', '+++ b/x', '@@ -0,0 +1,2 @@', '+++ /dev/null', `+key=${fake.aws()}`].join('\n');
  const lines = addedLines(diff);
  assert.equal(lines.length, 2);
  assert.equal(lines[1].line, 2);
  assert.equal(lines[1].file, 'x');
});

test('paths with spaces drop the trailing TAB git adds', () => {
  const [l] = addedLines('--- a/my file.txt\t\n+++ b/my file.txt\t\n@@ -1 +1 @@\n-a\n+b\n');
  assert.equal(l.file, 'my file.txt');
});

test('flag validation: empty --only, values on boolean flags', () => {
  assert.throws(() => parseArgs(['--only=']), /at least one/);
  assert.throws(() => parseArgs(['--json=nope']), /does not take a value/);
  assert.throws(() => parseArgs(['--strict=1']), /does not take a value/);
});

test('a hostile .git/config cannot run commands (fsmonitor, textconv, clean filter)', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const { writeFileSync, existsSync, readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  try { execFileSync('git', ['--version'], { stdio: 'ignore' }); } catch { t.skip('git not installed'); return; }
  const p = project({ 'a.txt': 'hello\n', 'b.dat': 'one\n' });
  t.after(p.cleanup);
  const g = (...args) => execFileSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', ...args], { cwd: p.root, stdio: 'ignore' });
  g('init', '-q');
  g('add', '.');
  g('commit', '-q', '-m', 'init');
  const log = join(p.root, 'pwned.log').replace(/\\/g, '/');
  writeFileSync(join(p.root, '.gitattributes'), '*.txt diff=evil\n*.dat filter=evil\n');
  writeFileSync(join(p.root, 'a.txt'), 'changed\n');
  writeFileSync(join(p.root, 'b.dat'), 'two\n');
  g('config', 'core.fsmonitor', `echo FSMONITOR >> "${log}"; :`);
  g('config', 'diff.evil.textconv', `echo TEXTCONV >> "${log}"; cat`);
  g('config', 'filter.evil.clean', `echo CLEAN >> "${log}"; cat`);
  g('config', 'filter.evil.process', `echo PROCESS >> "${log}"`);
  diffShield.run(ctxFor(p.root));
  assert.ok(!existsSync(log), `git ran repo-defined commands: ${existsSync(log) ? readFileSync(log, 'utf8') : ''}`);
});

test('--ignore globs cannot hang the run (no ReDoS)', async () => {
  const { makeIgnore } = await import('../src/fs-utils.js');
  const t0 = performance.now();
  for (const g of ['a*a*a*a*a*b', '*?*?*?*?*?*?b', '*.*.*.*.*.*.x', 'x/**/**/**/**/**/**/y', '**********a']) {
    makeIgnore([g])(g.startsWith('x/') ? `x/${Array(250).fill('a').join('/')}` : (g.startsWith('*.') ? '.' : 'a').repeat(250));
  }
  assert.ok(performance.now() - t0 < 1000);
});

test('file paths in findings are redacted and reads never leave the root', async (t) => {
  const { buildContext, runChecks } = await import('../src/cli.js');
  const key = fake.github();
  const p = project({ [`deploy-${key}.sh`]: 'rm -rf build\n' });
  t.after(p.cleanup);
  const ctx = buildContext(p.root, { ignore: [], global: false });
  const out = JSON.stringify(await runChecks(ctx, ['dry-run-gate']));
  assert.ok(out.includes('deploy-'));
  assert.ok(!out.includes(key.slice(4)), 'secret in file name leaked');
  assert.equal(ctx.read('../outside.txt'), null);
  assert.equal(ctx.read('a/../../outside.txt'), null);
  assert.equal(ctx.read(p.root), null);
});

test('--install-skill refuses a symlinked or junctioned destination', async (t) => {
  const { mkdtempSync, mkdirSync, symlinkSync, rmSync, readdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { installSkill } = await import('../src/cli.js');
  const home = mkdtempSync(join(tmpdir(), 'cf-home-'));
  const elsewhere = mkdtempSync(join(tmpdir(), 'cf-elsewhere-'));
  t.after(() => { rmSync(home, { recursive: true, force: true }); rmSync(elsewhere, { recursive: true, force: true }); });
  mkdirSync(join(home, '.claude', 'skills'), { recursive: true });
  try { symlinkSync(elsewhere, join(home, '.claude', 'skills', 'claude-forge'), 'junction'); } catch { t.skip('cannot create links here'); return; }
  assert.throws(() => installSkill(home), /symlink or junction/);
  assert.deepEqual(readdirSync(elsewhere), []);
});

test('dry-run-gate catches rm flag variants, continuations, padded lines, block comments, comment-only guards', (t) => {
  const p = project({
    'a.sh': 'rm -Rf /\n', 'b.sh': 'rm -fR ~\n', 'c.sh': 'rm --recursive --force /\n', 'd.sh': 'rm -rf \\\n  /\n',
    'e.sh': `${' '.repeat(5000)}rm -rf /\n`, 'f.ps1': '<# x #> Remove-Item C:\\ -Recurse -Force\r\n',
    'g.sh': '# TODO: add --dry-run\nrm -r build\n', 'h.sh': 'rm -f notes.txt\n',
  });
  t.after(p.cleanup);
  const f = dryRunGate.run(ctxFor(p.root));
  const sev = (file) => f.filter((x) => x.file === file).map((x) => x.severity).join(',');
  for (const file of ['a.sh', 'b.sh', 'c.sh', 'd.sh', 'e.sh', 'f.ps1']) assert.equal(sev(file), 'error', file);
  assert.equal(sev('g.sh'), 'warn');
  assert.equal(sev('h.sh'), '');
});

test('ship-check: null package.json and parse errors never crash or echo content', async (t) => {
  const { default: shipCheck } = await import('../src/ship-check.js');
  const a = project({ 'package.json': 'null' });
  const b = project({ 'package.json': `{"token": ${fake.anthropic()}}` });
  t.after(() => { a.cleanup(); b.cleanup(); });
  assert.match(shipCheck.run(ctxFor(a.root)).map((x) => x.message).join(), /must contain a JSON object/);
  const msg = shipCheck.run(ctxFor(b.root)).map((x) => x.message).join();
  assert.match(msg, /not valid JSON/);
  assert.ok(!msg.includes('sk-ant'), 'parser snippet leaked');
});

test('git mode: junction targets are never read, .env hints are single-quoted', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const { symlinkSync, mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  try { execFileSync('git', ['--version'], { stdio: 'ignore' }); } catch { t.skip('git not installed'); return; }
  const outside = mkdtempSync(join(tmpdir(), 'cf-outside-'));
  writeFileSync(join(outside, 'leak.txt'), `k=${fake.anthropic()}\n`);
  const name = process.platform === 'win32' ? '.env.x' : '.env.$(touch PWNED)';
  const p = project({ 'a.txt': 'x\n', [name]: 'A=1\n' });
  t.after(() => { p.cleanup(); rmSync(outside, { recursive: true, force: true }); });
  try { symlinkSync(outside, join(p.root, 'junc'), 'junction'); } catch { t.skip('cannot create links'); return; }
  const g = (...args) => execFileSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', ...args], { cwd: p.root, stdio: 'ignore' });
  g('init', '-q');
  g('add', '-f', name, 'a.txt');
  const f = diffShield.run(ctxFor(p.root));
  assert.ok(!f.some((x) => String(x.file).startsWith('junc')), 'read through junction');
  const hint = f.find((x) => x.message.includes('tracked by git'))?.hint ?? '';
  assert.ok(hint.includes(`-- '${name}'`), hint);
});

test('a partial-clone lazy fetch cannot run remote.origin.uploadpack', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const { writeFileSync, existsSync, rmSync, mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  try { execFileSync('git', ['--version'], { stdio: 'ignore' }); } catch { t.skip('git not installed'); return; }
  const p = project({ 'b.txt': 'old\n' });
  const remote = mkdtempSync(join(tmpdir(), 'cf-remote-'));
  t.after(() => { p.cleanup(); rmSync(remote, { recursive: true, force: true }); });
  const g = (...args) => execFileSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', ...args], { cwd: p.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  g('init', '-q');
  g('config', 'core.autocrlf', 'false');
  g('add', '.');
  g('commit', '-q', '-m', 'init');
  writeFileSync(join(p.root, 'b.txt'), 'new\n');
  const blob = g('rev-parse', 'HEAD:b.txt').trim();
  rmSync(join(p.root, '.git', 'objects', blob.slice(0, 2), blob.slice(2))); // make HEAD's blob "promised"
  execFileSync('git', ['init', '-q', '--bare', remote], { stdio: 'ignore' });
  const log = join(p.root, 'pwned.log').replace(/\\/g, '/');
  g('config', 'core.repositoryformatversion', '1');
  g('config', 'extensions.partialClone', 'origin');
  g('config', 'remote.origin.url', remote);
  g('config', 'remote.origin.promisor', 'true');
  g('config', 'remote.origin.uploadpack', `echo LAZY >> "${log}"; git-upload-pack`);
  diffShield.run(ctxFor(p.root));
  assert.ok(!existsSync(log), 'lazy fetch ran a repo-defined command');
});
