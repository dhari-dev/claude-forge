// Secret detection and redaction. A detected value is never returned in full.

/** @type {{id: string, label: string, re: RegExp, severity: 'error'|'warn', group?: number}[]} */
export const SECRET_PATTERNS = [
  { id: 'private-key', label: 'Private key block', re: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g, severity: 'error' },
  { id: 'anthropic', label: 'Anthropic API key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g, severity: 'error' },
  { id: 'openai', label: 'OpenAI API key', re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/g, severity: 'error' },
  { id: 'github', label: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})/g, severity: 'error' },
  { id: 'aws', label: 'AWS access key id', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, severity: 'error' },
  { id: 'google', label: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}/g, severity: 'error' },
  { id: 'slack', label: 'Slack token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, severity: 'error' },
  { id: 'stripe', label: 'Stripe live key', re: /\b(?:sk|rk)_live_[0-9A-Za-z]{24,}/g, severity: 'error' },
  { id: 'discord', label: 'Discord bot token', re: /\b[MNO][A-Za-z0-9_-]{23,25}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}/g, severity: 'error' },
  {
    id: 'generic-assignment',
    label: 'Hard-coded credential',
    // Bounded quantifiers keep this linear on adversarial lines (no ReDoS).
    re: /\b[A-Za-z0-9_]{0,40}(?:api[_-]?key|secret|token|passw(?:or)?d)[A-Za-z0-9_]{0,40}["']?[ \t]{0,20}[:=][ \t]{0,20}["']([^\s"'`]{12,512})["']/gi,
    severity: 'warn',
    group: 1,
  },
];

const PLACEHOLDER = /^(?:x+|\*+|\.+|<.*>|\$\{.*\}|\{\{.*\}\})$|your|example|sample|dummy|changeme|placeholder|redacted|process\.env|xxxx|test[_-]?(?:key|token)/i;

/** Masks a value, keeping at most 4 leading characters as a hint. */
export function mask(value) {
  const keep = value.length >= 16 ? 4 : 0;
  return `${value.slice(0, keep)}…[REDACTED]`;
}

/**
 * Finds secrets in one line.
 * @returns {{id: string, label: string, severity: 'error'|'warn', column: number, masked: string}[]}
 */
export function findSecrets(line) {
  const hits = [];
  const taken = [];
  for (const p of SECRET_PATTERNS) {
    p.re.lastIndex = 0;
    for (const m of line.matchAll(p.re)) {
      const value = p.group ? m[p.group] : m[0];
      if (value === undefined) continue;
      const start = p.group ? m.index + m[0].indexOf(value) : m.index;
      const end = start + value.length;
      if (taken.some(([s, e]) => start < e && end > s)) continue; // already caught by a stricter pattern
      if (p.group && PLACEHOLDER.test(value)) continue;
      taken.push([start, end]);
      hits.push({ id: p.id, label: p.label, severity: p.severity, column: start + 1, masked: p.id === 'private-key' ? '-----BEGIN …[REDACTED]' : mask(value) });
    }
  }
  return hits;
}

/** Returns the line with every detected secret masked, safe to print. */
export function redactLine(line) {
  const spans = [];
  for (const p of SECRET_PATTERNS) {
    p.re.lastIndex = 0;
    for (const m of line.matchAll(p.re)) {
      const value = p.group ? m[p.group] : m[0];
      if (value === undefined || (p.group && PLACEHOLDER.test(value))) continue;
      const start = p.group ? m.index + m[0].indexOf(value) : m.index;
      spans.push([start, start + value.length]);
    }
  }
  spans.sort((a, b) => b[0] - a[0]);
  let out = line;
  let lastStart = Infinity;
  for (const [s, e] of spans) {
    if (e > lastStart) continue; // overlapping span, already masked
    out = out.slice(0, s) + mask(line.slice(s, e)) + out.slice(e);
    lastStart = s;
  }
  return out;
}

/** Redacts a multi-line string (CRLF-safe). */
export const redact = (text) => text.split(/(\r?\n)/).map((part, i) => (i % 2 ? part : redactLine(part))).join('');
