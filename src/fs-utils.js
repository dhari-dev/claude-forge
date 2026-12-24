// File walking, ignore globs, safe text reading and a shell-free git helper.
import { readdirSync, lstatSync, openSync, readSync, closeSync, fstatSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { execFileSync } from 'node:child_process';

export const DEFAULT_IGNORES = [
  '.git', 'node_modules', 'dist', 'build', 'coverage', '.next', 'out',
  'vendor', '.venv', 'venv', '__pycache__', '.turbo', '.cache',
];
export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_FILES = 20000;

/** Matches one path segment against *, ? wildcards in O(len(p)·len(s)) worst case (no regex, no ReDoS). */
function matchSegment(p, s) {
  let pi = 0;
  let si = 0;
  let star = -1;
  let mark = 0;
  while (si < s.length) {
    if (pi < p.length && (p[pi] === '?' || p[pi] === s[si])) { pi++; si++; }
    else if (pi < p.length && p[pi] === '*') { star = pi++; mark = si; }
    else if (star !== -1) { pi = star + 1; si = ++mark; }
    else return false;
  }
  while (p[pi] === '*') pi++;
  return pi === p.length;
}

/**
 * Compiles a glob (*, ?, and ** as a whole segment) into a matcher over forward-slash paths.
 * Segment-wise DP with memo keeps matching polynomial for any user-supplied pattern.
 */
export function compileGlob(glob) {
  const pat = glob.split('/').map((seg) => (seg.includes('**') && seg !== '**' ? seg.replace(/\*+/g, '*') : seg))
    .filter((seg, i, arr) => !(seg === '**' && arr[i - 1] === '**'));
  return {
    test(path) {
      const segs = path.split('/');
      const memo = new Map();
      const go = (i, j) => {
        const key = i * 100003 + j;
        if (memo.has(key)) return memo.get(key);
        let r;
        if (i === pat.length) r = j === segs.length;
        else if (pat[i] === '**') r = go(i + 1, j) || (j < segs.length && go(i, j + 1));
        else r = j < segs.length && matchSegment(pat[i], segs[j]) && go(i + 1, j + 1);
        memo.set(key, r);
        return r;
      };
      return go(0, 0);
    },
  };
}

/**
 * gitignore-like matcher: a pattern without "/" matches any path segment,
 * a pattern with "/" matches from the root; a match on a directory covers everything under it.
 */
export function makeIgnore(patterns) {
  const rules = patterns
    .map((p) => p.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, ''))
    .filter(Boolean)
    .map((p) => ({ anchored: p.includes('/'), re: compileGlob(p.replace(/^\//, '')) }));
  return (rel) => {
    const segs = rel.split('/');
    for (const { anchored, re } of rules) {
      if (anchored) {
        for (let i = 1; i <= segs.length; i++) if (re.test(segs.slice(0, i).join('/'))) return true;
      } else if (segs.some((s) => re.test(s))) return true;
    }
    return false;
  };
}

export const toPosix = (p) => p.split(sep).join('/');

/** Lists files under root (relative, forward slashes). Never follows symlinks. */
export function walk(root, isIgnored) {
  const files = [];
  const unreadable = [];
  let truncated = false;
  const stack = [''];
  while (stack.length) {
    const dirRel = stack.pop();
    let entries;
    try { entries = readdirSync(join(root, dirRel), { withFileTypes: true }); } catch { unreadable.push(dirRel || '.'); continue; }
    for (const e of entries) {
      const rel = dirRel ? `${dirRel}/${e.name}` : e.name;
      if (isIgnored(rel)) continue;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) stack.push(rel);
      else if (e.isFile()) {
        if (files.length >= MAX_FILES) { truncated = true; break; }
        files.push(rel);
      }
    }
    if (truncated) break;
  }
  files.sort();
  return { files, truncated, unreadable };
}

/** Returns file text (BOM stripped) or null for missing, binary or oversized files. */
export function readTextFile(abs) {
  try {
    if (!lstatSync(abs).isFile()) return null;
    // One open per file (opens dominate scan time on Windows with antivirus).
    const fd = openSync(abs, 'r');
    let buf;
    try {
      const { size } = fstatSync(fd);
      if (size > MAX_FILE_BYTES) return null;
      buf = Buffer.alloc(size);
      let got = 0;
      while (got < size) {
        const n = readSync(fd, buf, got, size - got, got);
        if (n === 0) break;
        got += n;
      }
      buf = buf.subarray(0, got);
    } finally { closeSync(fd); }
    if (buf.subarray(0, 8000).includes(0)) return null;
    return buf.toString('utf8').replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

export const splitLines = (text) => text.split(/\r?\n/);

// The scanned folder may be untrusted: its .git/config can name commands that git runs during
// diff/status (core.fsmonitor, filter.<x>.clean/process, diff.<x>.textconv, external diff).
// Command-line -c beats every config file, so each call switches those off.
// protocol.allow=never + GIT_NO_LAZY_FETCH stop a partial-clone lazy fetch from running remote.*.uploadpack.
const HARDEN = ['-c', 'core.fsmonitor=false', '-c', 'core.quotepath=off', '-c', 'protocol.allow=never', '--no-pager'];
const GIT_ENV = { GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat', GIT_EXTERNAL_DIFF: '' };
const filterCache = new Map();

function rawGit(cwd, args) {
  try {
    return execFileSync('git', args, {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 32 * 1024 * 1024, windowsHide: true,
      env: { ...process.env, ...GIT_ENV },
    });
  } catch {
    return null;
  }
}

/** -c overrides that blank every configured filter driver (reading config never runs it). */
function filterOverrides(cwd) {
  if (!filterCache.has(cwd)) {
    const out = rawGit(cwd, [...HARDEN, 'config', '--null', '--get-regexp', '^filter\\.']) ?? '';
    const names = new Set();
    for (const rec of out.split('\0')) {
      const key = rec.split('\n')[0];
      const m = /^filter\.(.+)\.[^.]+$/.exec(key);
      if (m) names.add(m[1]);
    }
    filterCache.set(cwd, [...names].flatMap((n) => ['clean', 'smudge', 'process'].flatMap((v) => ['-c', `filter.${n}.${v}=`]).concat(['-c', `filter.${n}.required=false`])));
  }
  return filterCache.get(cwd);
}

/**
 * Runs git with an argv array (never a shell, so no injection) and with repo-defined
 * command hooks disabled. Returns stdout, or null if git or the repo is unavailable.
 */
export function git(cwd, args) {
  const isDiff = args[0] === 'diff';
  const sub = isDiff ? ['diff', '--no-textconv', '--no-ext-diff', ...args.slice(1)] : args;
  return rawGit(cwd, [...HARDEN, ...filterOverrides(cwd), ...sub]);
}

export const relTo = (root, abs) => toPosix(relative(root, abs));
