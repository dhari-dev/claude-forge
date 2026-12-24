// diff-shield: secrets in pending changes (staged, unstaged, untracked) or, outside git, the working tree.
// Every value is masked before it leaves this module.
import { git, splitLines } from './fs-utils.js';
import { findSecrets } from './redact.js';

const ENV_FILE = /(?:^|\/)\.env(?:\.[^/]*)?$/;
// POSIX single quotes: a pasted hint can't expand $(...) or backticks from a hostile file name.
const shellQuote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
const ENV_TEMPLATE = /\.(?:example|sample|template|dist|defaults)$/i;

/**
 * Parses `git diff -U0` output into added lines: { file, line, text }.
 * Hunk line counts decide what is content, so an added line that itself starts with "++ " can't pose as a header.
 */
export function addedLines(diff) {
  const out = [];
  let file = null;
  let lineNo = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const raw of splitLines(diff)) {
    if (oldLeft > 0 || newLeft > 0) {
      if (raw.startsWith('+')) {
        if (file) out.push({ file, line: lineNo, text: raw.slice(1) });
        lineNo++;
        newLeft--;
      } else if (raw.startsWith('-')) oldLeft--;
      else if (raw.startsWith(' ')) { oldLeft--; newLeft--; lineNo++; }
      continue; // "\ No newline at end of file" and anything else inside a hunk
    }
    if (raw.startsWith('+++ ')) {
      const p = raw.slice(4).replace(/\t$/, ''); // git appends a TAB after paths with spaces
      file = p === '/dev/null' ? null : p.replace(/^"?b\//, '').replace(/"$/, '');
    } else if (raw.startsWith('@@')) {
      const m = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(raw);
      if (!m) continue;
      oldLeft = m[1] === undefined ? 1 : Number(m[1]);
      lineNo = Number(m[2]);
      newLeft = m[3] === undefined ? 1 : Number(m[3]);
    }
  }
  return out;
}

function scan(entries, ctx, findings) {
  for (const { file, line, text } of entries) {
    // .env is where secrets belong; whether it is ignored is reported separately below.
    if (ctx.isIgnored(file) || (ENV_FILE.test(file) && !ENV_TEMPLATE.test(file))) continue;
    for (const hit of findSecrets(text)) {
      findings.push({
        file, line, column: hit.column, severity: hit.severity,
        message: `${hit.label}: ${hit.masked}`,
        hint: 'Move it to .env (git-ignored), rotate the key, and read it via process.env.',
      });
    }
  }
}

export default {
  id: 'diff-shield',
  title: 'No secrets in pending changes',
  run(ctx) {
    const findings = [];
    const inRepo = git(ctx.root, ['rev-parse', '--is-inside-work-tree'])?.trim() === 'true';

    if (!inRepo) {
      findings.push({ severity: 'info', message: 'Not a git repository: scanned the whole working tree instead of the diff.' });
      let unread = 0;
      for (const file of ctx.files) {
        const text = ctx.read(file);
        if (text === null) { unread++; continue; }
        scan(splitLines(text).map((t, i) => ({ file, line: i + 1, text: t })), ctx, findings);
      }
      if (unread) findings.push({ severity: 'info', message: `${unread} file(s) not scanned (binary, unreadable or over 1 MB).` });
    } else {
      const diffArgs = ['-U0', '--no-color', '--relative'];
      const staged = git(ctx.root, ['diff', '--cached', ...diffArgs]);
      const unstaged = git(ctx.root, ['diff', ...diffArgs]);
      if (staged === null || unstaged === null) {
        findings.push({ severity: 'warn', message: 'Could not read the git diff (too large or git failed): pending changes were not scanned.' });
      }
      const seen = new Set();
      const entries = [...addedLines(staged ?? ''), ...addedLines(unstaged ?? '')].filter((e) => {
        const k = `${e.file}:${e.line}:${e.text}`;
        return !seen.has(k) && seen.add(k);
      });
      scan(entries, ctx, findings);

      // -z: raw names, so tabs, newlines and quotes in names don't get C-quoted into unreadable paths.
      const untracked = (git(ctx.root, ['ls-files', '-z', '--others', '--exclude-standard']) ?? '').split('\0').filter(Boolean);
      let unread = 0;
      for (const file of untracked) {
        if (ctx.isIgnored(file)) continue;
        const text = ctx.read(file);
        if (text === null) { unread++; continue; }
        scan(splitLines(text).map((t, i) => ({ file, line: i + 1, text: t })), ctx, findings);
      }

      if (unread) findings.push({ severity: 'info', message: `${unread} untracked file(s) not scanned (binary, unreadable or over 1 MB).` });

      const tracked = (git(ctx.root, ['ls-files', '-z']) ?? '').split('\0').filter(Boolean);
      for (const file of tracked) {
        if (ENV_FILE.test(file) && !ENV_TEMPLATE.test(file)) {
          findings.push({ file, severity: 'error', message: 'A .env file is tracked by git', hint: `git rm --cached -- ${shellQuote(file)} and add it to .gitignore, then rotate its keys.` });
        }
      }
      for (const file of untracked) {
        if (ENV_FILE.test(file) && !ENV_TEMPLATE.test(file)) {
          findings.push({ file, severity: 'error', message: '.env file is not git-ignored and would be committed by "git add ."', hint: 'Add .env* (with !.env.example) to .gitignore.' });
        }
      }
    }
    return findings;
  },
};
