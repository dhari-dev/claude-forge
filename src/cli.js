// claude-forge CLI: argument parsing, check orchestration, output and exit codes.
// Exit codes: 0 pass, 1 findings fail the run, 2 usage error or a check crashed.
import { existsSync, statSync, lstatSync, readFileSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { DEFAULT_IGNORES, makeIgnore, walk, readTextFile } from './fs-utils.js';
import { redact } from './redact.js';
import dryRunGate from './dry-run-gate.js';
import diffShield from './diff-shield.js';
import contextDistill from './context-distill.js';
import ruleConflict from './rule-conflict.js';
import shipCheck from './ship-check.js';

export const CHECKS = [dryRunGate, diffShield, contextDistill, ruleConflict, shipCheck];
const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8')).version;

const HELP = `claude-forge ${VERSION}
Pre-flight checks for Claude Code projects.

Usage: claude-forge [dir] [options]

Options:
  --json              Machine-readable output (secrets stay redacted)
  --strict            Warnings fail the run too
  --ignore <globs>    Skip paths (repeatable or comma-separated), e.g. --ignore "fixtures/**,*.log"
  --only <checks>     Run only these checks (comma-separated)
  --no-global         Do not read ~/.claude/CLAUDE.md
  --install-skill     Install the claude-forge skill into ~/.claude/skills and exit
  -h, --help          Show this help
  -v, --version       Show the version

Checks: ${CHECKS.map((c) => c.id).join(', ')}
Exit codes: 0 pass · 1 failed · 2 usage error or crashed check`;

class UsageError extends Error {}

export function parseArgs(argv) {
  const opts = { dir: '.', json: false, strict: false, ignore: [], only: null, global: true, installSkill: false, help: false, version: false };
  let dirSet = false;
  const takeValue = (i, flag, inline) => {
    if (inline !== undefined) return [inline, i];
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new UsageError(`${flag} needs a value`);
    return [v, i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const flag = eq > 0 ? arg.slice(0, eq) : arg;
    const inline = eq > 0 ? arg.slice(eq + 1) : undefined;
    if (inline !== undefined && !['--ignore', '--only'].includes(flag)) throw new UsageError(`${flag} does not take a value`);
    switch (flag) {
      case '--json': opts.json = true; break;
      case '--strict': opts.strict = true; break;
      case '--no-global': opts.global = false; break;
      case '--install-skill': opts.installSkill = true; break;
      case '-h': case '--help': opts.help = true; break;
      case '-v': case '--version': opts.version = true; break;
      case '--ignore': { let v; [v, i] = takeValue(i, flag, inline); opts.ignore.push(...v.split(',')); break; }
      case '--only': {
        let v; [v, i] = takeValue(i, flag, inline);
        opts.only = v.split(',').map((s) => s.trim()).filter(Boolean);
        if (!opts.only.length) throw new UsageError('--only needs at least one check');
        const bad = opts.only.filter((id) => !CHECKS.some((c) => c.id === id));
        if (bad.length) throw new UsageError(`Unknown check: ${bad.join(', ')}`);
        break;
      }
      default:
        if (arg.startsWith('-')) throw new UsageError(`Unknown option: ${arg}`);
        if (dirSet) throw new UsageError(`Only one directory can be given (got "${opts.dir}" and "${arg}")`);
        opts.dir = arg;
        dirSet = true;
    }
  }
  return opts;
}

const forgeHome = () => process.env.CLAUDE_FORGE_HOME || homedir();

export function installSkill(home = forgeHome()) {
  const src = join(PKG_ROOT, 'skills', 'claude-forge', 'SKILL.md');
  const destDir = join(home, '.claude', 'skills', 'claude-forge');
  const dest = join(destDir, 'SKILL.md');
  const next = readFileSync(src, 'utf8');
  // Refuse to write through a symlink or junction: the write must land in the real skills folder.
  for (const p of [join(home, '.claude'), join(home, '.claude', 'skills'), destDir, dest]) {
    if (existsSync(p) && lstatSync(p).isSymbolicLink()) throw new Error(`${p} is a symlink or junction; remove it and retry`);
  }
  if (existsSync(dest)) {
    const current = readFileSync(dest, 'utf8');
    if (current === next) return { dest, status: 'unchanged' };
    const backup = `${dest}.${new Date().toISOString().replace(/[:.]/g, '-')}.bak`; // never lose a locally edited copy
    copyFileSync(dest, backup);
    writeFileSync(dest, next);
    return { dest, status: 'updated', backup };
  }
  mkdirSync(destDir, { recursive: true });
  writeFileSync(dest, next);
  return { dest, status: 'installed' };
}

export function buildContext(root, opts) {
  const isIgnored = makeIgnore([...DEFAULT_IGNORES, ...opts.ignore]);
  const { files, truncated, unreadable } = walk(root, isIgnored);
  const cache = new Map();
  const known = new Set(files);
  const read = (rel) => {
    // Only files the walk itself found: git output or package.json paths can't reach outside root
    // (junctions, ../, absolute paths) or probe whether a file exists.
    if (!known.has(rel) || isAbsolute(rel)) return null;
    if (cache.has(rel)) return cache.get(rel);
    const text = readTextFile(join(root, rel));
    if (text === null || text.length <= CACHE_MAX_CHARS) cache.set(rel, text); // big files are re-read, not kept in RAM
    return text;
  };
  const globalFiles = [];
  if (opts.global) {
    const text = readTextFile(join(forgeHome(), '.claude', 'CLAUDE.md'));
    if (text !== null) globalFiles.push({ label: '~/.claude/CLAUDE.md', text });
  }
  return { root, files, truncated, unreadable, read, isIgnored, globalFiles };
}

const CACHE_MAX_CHARS = 64 * 1024;
const SEVERITY_ORDER = { error: 0, warn: 1, info: 2 };

export async function runChecks(ctx, only) {
  const results = [];
  for (const check of CHECKS) {
    if (only && !only.includes(check.id)) continue;
    let findings;
    let crashed = false;
    try {
      findings = await check.run(ctx);
    } catch (e) {
      crashed = true;
      findings = [{ severity: 'error', message: `Check crashed: ${redact(String(e?.message ?? e))}` }];
    }
    // Defense in depth: no message or hint leaves a check unredacted.
    findings = findings
      .map((f) => ({ check: check.id, ...f, ...(f.file ? { file: redact(f.file) } : {}), message: redact(f.message), ...(f.hint ? { hint: redact(f.hint) } : {}) }))
      .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || String(a.file ?? '').localeCompare(String(b.file ?? '')) || (a.line ?? 0) - (b.line ?? 0));
    results.push({ id: check.id, title: check.title, crashed, findings });
  }
  return results;
}

export function summarize(results, strict) {
  const count = (s) => results.reduce((n, r) => n + r.findings.filter((f) => f.severity === s).length, 0);
  const summary = { errors: count('error'), warnings: count('warn'), infos: count('info') };
  const crashed = results.some((r) => r.crashed);
  const failed = summary.errors > 0 || (strict && summary.warnings > 0);
  return { summary, crashed, ok: !failed && !crashed, exitCode: crashed ? 2 : failed ? 1 : 0 };
}

function palette(stream) {
  const color = stream.isTTY && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
  const paint = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  // Legacy Windows consoles (no Windows Terminal / VS Code) mangle ✔✖⚠.
  const ascii = process.env.CLAUDE_FORGE_ASCII === '1' || (process.platform === 'win32' && !process.env.WT_SESSION && !process.env.TERM_PROGRAM);
  return {
    red: paint('31'), green: paint('32'), yellow: paint('33'), dim: paint('2'), bold: paint('1'), cyan: paint('36'),
    sym: ascii ? { ok: 'OK', error: 'x', warn: '!', info: 'i', arrow: '->' } : { ok: '✔', error: '✖', warn: '⚠', info: 'ℹ', arrow: '→' },
  };
}

export function renderText(report, stream = process.stdout) {
  const p = palette(stream);
  const tone = { error: p.red, warn: p.yellow, info: p.dim };
  const out = [`${p.bold('claude-forge')} ${p.dim(`v${report.version} · ${report.root}`)}`, ''];
  const width = Math.max(...report.checks.map((c) => c.id.length));
  for (const c of report.checks) {
    const errs = c.findings.filter((f) => f.severity === 'error').length;
    const warns = c.findings.filter((f) => f.severity === 'warn').length;
    const status = c.crashed ? p.red(`${p.sym.error} crashed`)
      : errs ? p.red(`${p.sym.error} ${errs} error${errs > 1 ? 's' : ''}${warns ? `, ${warns} warning${warns > 1 ? 's' : ''}` : ''}`)
        : warns ? p.yellow(`${p.sym.warn} ${warns} warning${warns > 1 ? 's' : ''}`)
          : p.green(`${p.sym.ok} passed`);
    out.push(`${p.bold(c.id.padEnd(width))}  ${status}  ${p.dim(c.title)}`);
    for (const f of c.findings) {
      const where = f.file ? `${f.file}${f.line ? `:${f.line}` : ''}${f.column ? `:${f.column}` : ''}  ` : '';
      out.push(`  ${tone[f.severity](p.sym[f.severity])} ${p.cyan(where)}${f.message}`);
      if (f.hint) out.push(`      ${p.dim(`${p.sym.arrow} ${f.hint}`)}`);
    }
  }
  const { errors, warnings } = report.summary;
  out.push('');
  if (report.unreadable.length) out.push(p.yellow(`${p.sym.warn} ${report.unreadable.length} folder(s) could not be read and were skipped: ${report.unreadable.slice(0, 3).join(', ')}${report.unreadable.length > 3 ? ', …' : ''}`));
  if (report.truncated) out.push(p.yellow(`${p.sym.warn} Stopped after 20000 files; use --ignore to narrow the scan.`));
  const line = `${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}${report.strict ? ' (strict)' : ''}`;
  out.push(report.ok ? p.green(`${p.sym.ok} Ready · ${line}`) : p.red(`${p.sym.error} Not ready · ${line}`));
  return `${out.join('\n')}\n`;
}

export async function main(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    io.stderr.write(`claude-forge: ${e.message}\nRun claude-forge --help for usage.\n`);
    return 2;
  }
  if (opts.help) { io.stdout.write(`${HELP}\n`); return 0; }
  if (opts.version) { io.stdout.write(`${VERSION}\n`); return 0; }

  if (opts.installSkill) {
    try {
      const r = installSkill();
      if (opts.json) io.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
      else io.stdout.write(`Skill ${r.status}: ${r.dest}${r.backup ? `\nPrevious copy saved to ${r.backup}` : ''}\n`);
      return 0;
    } catch (e) {
      io.stderr.write(`claude-forge: could not install the skill (${e.message})\n`);
      return 2;
    }
  }

  const root = resolve(opts.dir);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    io.stderr.write(`claude-forge: not a directory: ${opts.dir}\n`);
    return 2;
  }
  const ctx = buildContext(root, opts);
  const checks = await runChecks(ctx, opts.only);
  const verdict = summarize(checks, opts.strict);
  const report = { version: VERSION, root: redact(root), strict: opts.strict, truncated: ctx.truncated, unreadable: ctx.unreadable.map(redact), ok: verdict.ok, summary: verdict.summary, checks };
  io.stdout.write(opts.json ? `${JSON.stringify(report, null, 2)}\n` : renderText(report, io.stdout));
  return verdict.exitCode;
}
