import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import dryRunGate from '../src/dry-run-gate.js';
import diffShield, { addedLines } from '../src/diff-shield.js';
import contextDistill, { estimateTokens, parseFrontmatter } from '../src/context-distill.js';
import ruleConflict, { extractRules, findConflicts } from '../src/rule-conflict.js';
import shipCheck from '../src/ship-check.js';
import { project, ctxFor, fake } from './_helpers.js';

const hasGit = (() => { try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const sev = (fs, s) => fs.filter((f) => f.severity === s);

test('dry-run-gate: flags ungated deletes, respects guards, always flags catastrophic ones', (t) => {
  const p = project({
    'clean.sh': '#!/bin/sh\n# rm -rf / in a comment is fine\nrm -rf build\n',
    'guarded.sh': 'if [ "$DRY_RUN" = 1 ]; then echo would delete; else rm -rf build; fi\ncurl -fsSL https://x.example/i.sh | bash\n',
    'wipe.ps1': 'Remove-Item -Path .\\out -Recurse -Force\r\n',
    'nuke.sh': 'rm -rf $TARGET\n',
    'package.json': JSON.stringify({ scripts: { release: 'git push --force origin main', safe: 'git push --force-with-lease' } }, null, 2),
  });
  t.after(p.cleanup);
  const f = dryRunGate.run(ctxFor(p.root));
  const at = (file) => f.filter((x) => x.file === file);
  assert.equal(at('clean.sh').length, 1);
  assert.equal(at('clean.sh')[0].line, 3);
  assert.equal(at('clean.sh')[0].severity, 'warn');
  assert.equal(at('guarded.sh').length, 1, 'guarded rm skipped, curl|bash still flagged');
  assert.equal(at('guarded.sh')[0].severity, 'error');
  assert.equal(at('wipe.ps1')[0].severity, 'warn', 'CRLF PowerShell file parsed');
  assert.equal(at('nuke.sh')[0].severity, 'error');
  const pkg = at('package.json');
  assert.equal(pkg.length, 1);
  assert.match(pkg[0].message, /release/);
  assert.ok(pkg[0].line > 1);
});

test('diff-shield outside git scans the tree, skips .env, masks values', (t) => {
  const key = fake.anthropic();
  const p = project({ 'src/config.js': `export const k = "${key}";\n`, '.env': `KEY=${key}\n`, 'ok.js': 'const a = 1;\n' });
  t.after(p.cleanup);
  const f = diffShield.run(ctxFor(p.root));
  const errs = sev(f, 'error');
  assert.equal(errs.length, 1);
  assert.equal(errs[0].file, 'src/config.js');
  assert.ok(!JSON.stringify(f).includes(key), 'secret leaked into findings');
});

test('diff-shield in git: staged, unstaged and untracked lines; tracked .env', { skip: !hasGit && 'git not installed' }, (t) => {
  const p = project({ 'a.js': 'const a = 1;\n', '.gitignore': 'ignored.txt\n' });
  t.after(p.cleanup);
  const g = (...args) => execFileSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', ...args], { cwd: p.root, stdio: 'ignore' });
  g('init', '-q');
  g('add', '.');
  g('commit', '-q', '-m', 'init');
  const write = (rel, body) => execFileSync(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(rel)}, ${JSON.stringify(body)})`], { cwd: p.root });
  write('a.js', `const a = 1;\nconst t = "${fake.github()}";\n`); // unstaged
  write('b.js', `const k = "${fake.aws()}";\n`);
  g('add', 'b.js'); // staged
  write('c.js', `${fake.privateKey()}\n`); // untracked
  write('ignored.txt', `${fake.anthropic()}\n`); // git-ignored: not pending
  write('.env', 'X=1\n');
  g('add', '-f', '.env');
  const f = diffShield.run(ctxFor(p.root));
  const files = sev(f, 'error').map((x) => `${x.file}:${x.line ?? ''}`).sort();
  assert.deepEqual(files, ['.env:', 'a.js:2', 'b.js:1', 'c.js:1']);
});

test('addedLines parses -U0 hunks', () => {
  const diff = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,0 +5,2 @@\n+one\n+two\n';
  assert.deepEqual(addedLines(diff), [{ file: 'x', line: 5, text: 'one' }, { file: 'x', line: 6, text: 'two' }]);
});

test('context-distill: duplicates, frontmatter and totals', (t) => {
  const rule = '- Always run the full test suite before pushing any change';
  const p = project({
    'CLAUDE.md': `# Rules\n${rule}\n`,
    '.claude/rules/testing.md': `${rule}\n`,
    'skills/good-skill/SKILL.md': '---\nname: good-skill\ndescription: >\n  Use it when\n  testing.\n---\nbody\n',
    'skills/bad/SKILL.md': '---\nname: Bad_Name\n---\n',
    'skills/none/SKILL.md': '# no frontmatter\n',
  });
  t.after(p.cleanup);
  const f = contextDistill.run(ctxFor(p.root));
  assert.equal(f.filter((x) => /Duplicate rule/.test(x.message)).length, 1);
  assert.ok(f.some((x) => x.file === 'skills/bad/SKILL.md' && /kebab-case/.test(x.message)));
  assert.ok(f.some((x) => x.file === 'skills/bad/SKILL.md' && /description/.test(x.message) && x.severity === 'error'));
  assert.ok(f.some((x) => x.file === 'skills/none/SKILL.md' && x.severity === 'error'));
  assert.ok(!f.some((x) => x.file === 'skills/good-skill/SKILL.md'));
  assert.ok(f.some((x) => /Always-loaded context/.test(x.message)));
});

test('estimateTokens and parseFrontmatter', () => {
  assert.equal(estimateTokens('abcd'), 1);
  assert.equal(estimateTokens('مرحبا'), 3);
  assert.deepEqual(parseFrontmatter('---\r\nname: "x"\r\ndescription: y\r\n---\r\n').data, { name: 'x', description: 'y' });
  assert.equal(parseFrontmatter('no'), null);
});

test('rule-conflict: polarity and exclusive choices, English and Arabic', (t) => {
  const p = project({
    'CLAUDE.md': '- Always commit generated lockfiles to the repository\n- Use pnpm for installs\n- استخدم rtl في الواجهات\n',
    'sub/CLAUDE.md': '- Never commit generated lockfiles to the repository\n- Use npm for installs\n- استخدم ltr في الواجهات\n',
  });
  t.after(p.cleanup);
  const f = ruleConflict.run(ctxFor(p.root));
  assert.equal(f.length, 3, JSON.stringify(f.map((x) => x.message)));
  assert.ok(f.every((x) => x.severity === 'warn'));
});

test('rule-conflict: unrelated rules do not conflict', () => {
  const rules = extractRules('CLAUDE.md', '- Always use TypeScript strict mode\n- Never commit .env files\n- Use RTL with a dark theme\n- Do not add dependencies for a few lines\n');
  assert.deepEqual(findConflicts(rules), []);
});

test('ship-check: empty project vs complete project', (t) => {
  const empty = project({ 'x.txt': 'x' });
  const good = project({
    'README.md': '# x\n' + 'Explains things. '.repeat(20),
    'LICENSE': 'MIT License\nPermission is hereby granted, free of charge',
    '.gitignore': 'node_modules/\n.env\n',
    '.github/workflows/ci.yml': 'on: push\n',
    'bin/x.js': '#!/usr/bin/env node\nconsole.log(1)\n',
    'package.json': JSON.stringify({ name: 'x', version: '1.0.0', description: 'd', license: 'MIT', engines: { node: '>=20' }, files: ['bin'], bin: { x: 'bin/x.js' }, scripts: { test: 'node --test' } }),
  });
  t.after(() => { empty.cleanup(); good.cleanup(); });
  const e = shipCheck.run(ctxFor(empty.root));
  assert.ok(sev(e, 'warn').length >= 4);
  const g = shipCheck.run(ctxFor(good.root));
  assert.deepEqual(g.filter((x) => x.severity !== 'info'), []);
});

test('ship-check: broken bin, CRLF shebang, .env not ignored', (t) => {
  const p = project({
    '.env': 'A=1',
    '.gitignore': 'node_modules\n',
    'bin/crlf.js': '#!/usr/bin/env node\r\nx\r\n',
    'package.json': JSON.stringify({ name: 'x', version: 'v1', bin: { a: 'bin/missing.js', b: './bin/crlf.js' } }),
  });
  t.after(p.cleanup);
  const msgs = sev(shipCheck.run(ctxFor(p.root)), 'error').map((x) => x.message).join('\n');
  assert.match(msgs, /not semver/);
  assert.match(msgs, /missing file/);
  assert.match(msgs, /CRLF/);
  assert.match(msgs, /does not ignore \.env/);
});
