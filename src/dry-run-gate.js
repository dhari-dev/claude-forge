// dry-run-gate: destructive commands in scripts must sit behind a dry-run / -WhatIf gate.
import { splitLines } from './fs-utils.js';

const SCRIPT_FILE = /(?:\.(?:sh|bash|zsh|ps1|psm1|cmd|bat)|(?:^|\/)Makefile|(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml|(?:^|\/)\.claude\/settings(?:\.local)?\.json)$/i;
const GUARD = /--dry-run|\bDRY_?RUN\b|-WhatIf\b|--what-if|--simulate|\bdryRun\b/i;
const CHUNK = 4096;
const COMMENT = /^\s*(?:#|\/\/|::|rem\s)/i;

// rm with any flag spelling (-rf, -Rf, -fR, --recursive --force); bounded quantifiers keep it linear.
const RM = /\brm\s+((?:-{1,2}[A-Za-z][A-Za-z-]{0,19}\s+){1,5})(?:--\s+)?([^\s;&|]{0,200})/g;
const RECURSIVE = /(?:^|\s)(?:-[A-Za-z]{0,8}[rR][A-Za-z]{0,8}|--recursive)(?=\s|$)/;
const CATASTROPHIC_TARGET = /^(?:\/\*?|~\/?\*?|\*|"?\$HOME"?\/?\*?|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?\/?\*?|[A-Za-z]:[\\/]?\*?)$/;

/** 'error' for rm -r on /, ~, *, a drive or an unquoted variable; 'warn' for any other recursive rm. */
function rmSeverity(line) {
  let worst = null;
  for (const m of line.matchAll(RM)) {
    if (!RECURSIVE.test(` ${m[1]}`)) continue;
    if (CATASTROPHIC_TARGET.test(m[2] ?? '')) return 'error';
    worst = 'warn';
  }
  return worst;
}

// "always" rules are unsafe even with a guard in the file.
const RULES = [
  { test: (l) => rmSeverity(l) === 'error', severity: 'error', always: true, msg: 'rm -r on /, ~, * or an unquoted variable', hint: 'Use an explicit, quoted path and guard empty variables: rm -rf -- "${DIR:?}/build".' },
  { re: /\b(?:curl|wget|iwr|Invoke-WebRequest)\b[^|\n]{0,500}\|\s*(?:sudo\s+)?(?:sh|bash|zsh|iex|Invoke-Expression|pwsh|powershell)\b/i, severity: 'error', always: true, msg: 'Remote script piped straight into a shell', hint: 'Download to a file, verify a checksum, then run it.' },
  { re: /\bmkfs(?:\.\w+)?\b|\bformat\s+[a-z]:|\bdd\s+[^\n]{0,500}\bof=\/dev\/(?:sd|nvme|disk)/i, severity: 'error', always: true, msg: 'Disk format / raw disk write', hint: 'Never automate this in project scripts.' },
  { test: (l) => rmSeverity(l) === 'warn', severity: 'warn', msg: 'Recursive delete (rm -r)', hint: 'Add a --dry-run mode that prints the paths first.' },
  { re: /\bRemove-Item\b[^\n]{0,500}?\s(?:[A-Za-z]:\\?|~|\$env:(?:USERPROFILE|HOMEDRIVE|SystemRoot)\\?)(?:\s|$)[^\n]{0,500}-Recurse\b|\bRemove-Item\b[^\n]{0,500}-Recurse\b[^\n]{0,500}?\s(?:[A-Za-z]:\\?|~)(?:\s|$)/i, severity: 'error', always: true, msg: 'Remove-Item -Recurse on a drive root or the home folder', hint: 'Target an explicit project subfolder.' },
  { re: /\bRemove-Item\b[^\n]{0,500}-Recurse\b/i, severity: 'warn', msg: 'Recursive delete (Remove-Item -Recurse)', hint: 'Support -WhatIf ([CmdletBinding(SupportsShouldProcess)]).' },
  { re: /\b(?:rmdir|rd)\s+\/s\b|\bdel\s+[^\n]{0,500}\/s\b/i, severity: 'warn', msg: 'Recursive delete (rmdir /s, del /s)', hint: 'Add a dry-run switch that lists targets first.' },
  { re: /\bgit\s+push\b[^\n]{0,500}(?:\s--force(?!-with-lease)\b|\s-f\b)/, severity: 'warn', msg: 'git push --force', hint: 'Use --force-with-lease, and never on the default branch.' },
  { re: /\bgit\s+reset\s+--hard\b|\bgit\s+clean\s+-[a-z]{0,8}f/, severity: 'warn', msg: 'Discards local changes (git reset --hard / git clean -f)', hint: 'Run git clean -n / git stash first, or gate behind --dry-run.' },
  { re: /\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE)\b/i, severity: 'warn', msg: 'Destructive SQL (DROP / TRUNCATE)', hint: 'Wrap in a transaction and require an explicit confirm flag.' },
  { re: /\bnpm\s+publish\b(?![^\n]{0,500}--dry-run)/, severity: 'warn', msg: 'npm publish without --dry-run step', hint: 'Run npm publish --dry-run (or npm pack --dry-run) first.' },
  { re: /\bchmod\s+-R\s+0?777\b/, severity: 'warn', msg: 'chmod -R 777', hint: 'Grant the narrowest permissions needed.' },
];

/** Joins shell line continuations (trailing backslash) so a split command is seen whole. */
function logicalLines(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    let text = lines[i];
    const start = i;
    while (/\\\s*$/.test(text) && i + 1 < lines.length && text.length < 64 * 1024) text = text.replace(/\\\s*$/, ' ') + lines[++i];
    out.push({ text, line: start + 1 });
  }
  return out;
}

const isCode = (line) => !COMMENT.test(line);
const stripBlockComment = (line) => line.replace(/^\s*<#.{0,2000}?#>/, '');

function scanLines(lines, guarded) {
  const out = [];
  for (const { text, line } of logicalLines(lines)) {
    const code = stripBlockComment(text);
    if (!isCode(code)) continue;
    // Long lines are checked in overlapping chunks: bounded regex work, nothing hidden past a cut.
    let hit = null;
    for (let at = 0; at < code.length && !hit; at += CHUNK - 256) {
      const part = code.slice(at, at + CHUNK);
      for (const r of RULES) {
        if (!(r.test ? r.test(part) : r.re.test(part))) continue;
        if (!r.always && (guarded || GUARD.test(code))) break;
        hit = r;
        break; // one finding per line, most severe rule first
      }
      if (code.length <= CHUNK) break;
    }
    if (hit) out.push({ line, severity: hit.severity, message: hit.msg, hint: hit.hint });
  }
  return out;
}

/** A guard only counts in code, not in a comment like "TODO: add --dry-run". */
const hasGuard = (lines) => lines.some((l) => isCode(stripBlockComment(l)) && GUARD.test(l));

export default {
  id: 'dry-run-gate',
  title: 'Destructive commands are gated',
  run(ctx) {
    const findings = [];
    for (const file of ctx.files) {
      if (file.endsWith('package.json')) {
        const text = ctx.read(file);
        let scripts;
        try { scripts = JSON.parse(text ?? '').scripts; } catch { continue; }
        if (!scripts || typeof scripts !== 'object') continue;
        const names = Object.keys(scripts);
        const guarded = names.some((n) => GUARD.test(n) || GUARD.test(String(scripts[n])));
        const lines = splitLines(text ?? '');
        for (const name of names) {
          const cmd = String(scripts[name]);
          for (const f of scanLines([cmd], guarded)) {
            const at = lines.findIndex((l) => l.includes(`"${name}"`));
            findings.push({ ...f, file, line: at + 1 || undefined, message: `${f.message} in script "${name}"` });
          }
        }
      } else if (SCRIPT_FILE.test(file)) {
        const text = ctx.read(file);
        if (text === null) continue;
        const lines = splitLines(text);
        for (const f of scanLines(lines, hasGuard(lines))) findings.push({ ...f, file });
      }
    }
    return findings;
  },
};
