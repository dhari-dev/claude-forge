// rule-conflict: contradictory instructions across CLAUDE.md files (global + project), English and Arabic.
import { splitLines } from './fs-utils.js';
import { CONTEXT_FILE } from './context-distill.js';
import { redact } from './redact.js';

const NEG = /\b(?:never|don'?t|do not|avoid|must not|mustn'?t|should not|shouldn'?t|no longer|forbid(?:den)?|disallow(?:ed)?|without)\b|(?:^|\s)(?:لا|ممنوع|تجنب|تجنّب|بدون|لا تستخدم|يمنع|يُمنع)(?:\s|$)/i;
const POS = /\b(?:always|must|use|prefer|do|require[sd]?|enable)\b|(?:^|\s)(?:دائما|دائماً|دايم|يجب|لازم|استخدم|فضّل|فضل)(?:\s|$)/i;
const STOP = new Set(('a an the to of in on for and or with by be is are it this that your you all any every from as at use using prefer always never must not do dont don\'t avoid should ' +
  'no without when only into than then also code file files لا في من على إلى الى عن مع أو او و ثم كل دائما دائماً يجب لازم استخدم ممنوع تجنب بدون').split(' '));

// Choices where two different positive "use X" rules contradict each other.
const EXCLUSIVE = [
  ['tabs', 'spaces'],
  ['npm', 'pnpm', 'yarn', 'bun'],
  ['single quotes', 'double quotes'],
  ['semicolons', 'no semicolons'],
  ['light theme', 'dark theme', 'light mode', 'dark mode'],
  ['ltr', 'rtl'],
  ['esm', 'commonjs'],
  ['jest', 'vitest', 'mocha'],
];

const words = (s) => new Set(s.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)));

/** Extracts bullet / sentence rules with a polarity. */
export function extractRules(file, text) {
  const rules = [];
  let inFence = false;
  splitLines(text).forEach((raw, i) => {
    if (/^\s*(?:```|~~~)/.test(raw)) { inFence = !inFence; return; }
    if (inFence || /^\s*(?:#|\||>)/.test(raw)) return;
    const shown = raw.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '').trim();
    // Markdown-stripped copy is for matching only; output uses `shown` so redaction still sees `ghp_…`, `sk_live_…`.
    const t = shown.replace(/[*_`]/g, '');
    if (t.length < 8) return;
    const neg = NEG.test(t);
    const pos = !neg && POS.test(t);
    if (!neg && !pos) return;
    rules.push({ file, line: i + 1, text: t, shown, polarity: neg ? -1 : 1, words: words(t) });
  });
  return rules;
}

// \b is ASCII-only in JS, so letter boundaries use \p{L} to work for Arabic too. Compiled once.
const PICKERS = EXCLUSIVE.map((group) => group.map((option) => ({
  option,
  re: new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:use|prefer|always use|استخدم)\\s+(?:only\\s+)?${option.replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}])`, 'iu'),
})));

export function findConflicts(rules) {
  const out = [];
  const picks = rules.map((r) => (r.polarity === 1 ? PICKERS.map((g) => g.find((p) => p.re.test(r.text))?.option) : null));
  // Inverted index: only pairs sharing at least one word are compared (avoids O(n²) on big rule sets).
  const index = new Map();
  rules.forEach((r, i) => { for (const w of r.words) (index.get(w) ?? index.set(w, []).get(w)).push(i); });
  const reported = new Set();
  rules.forEach((a, i) => {
    const shared = new Map();
    for (const w of a.words) for (const j of index.get(w)) if (j > i) shared.set(j, (shared.get(j) ?? 0) + 1);
    for (const [j, inter] of shared) {
      const b = rules[j];
      if (a.polarity === b.polarity || inter < 2) continue;
      if (inter / (a.words.size + b.words.size - inter) >= 0.5) { out.push({ a, b, why: 'opposite instructions on the same topic' }); reported.add(`${i}:${j}`); }
    }
  });
  // Exclusive choices: group positive rules by the option they pick.
  PICKERS.forEach((_, g) => {
    const chosen = [];
    picks.forEach((p, i) => { if (p?.[g]) chosen.push(i); });
    for (let x = 0; x < chosen.length; x++) {
      for (let y = x + 1; y < chosen.length; y++) {
        const i = chosen[x];
        const j = chosen[y];
        const oi = picks[i][g];
        const oj = picks[j][g];
        if (oi !== oj && !reported.has(`${i}:${j}`)) { out.push({ a: rules[i], b: rules[j], why: `"${oi}" vs "${oj}"` }); reported.add(`${i}:${j}`); }
      }
    }
  });
  return out;
}

const clip = (s) => (s.length > 70 ? `${s.slice(0, 67)}…` : s);

export default {
  id: 'rule-conflict',
  title: 'Instructions do not contradict',
  run(ctx) {
    const sources = [
      ...ctx.globalFiles.map((g) => ({ file: g.label, text: g.text })),
      ...ctx.files.filter((f) => CONTEXT_FILE.test(f)).map((f) => ({ file: f, text: ctx.read(f) })).filter((s) => s.text !== null),
    ];
    if (!sources.length) return [{ severity: 'info', message: 'No CLAUDE.md / AGENTS.md / .claude rules to compare.' }];
    const rules = sources.flatMap((s) => extractRules(s.file, s.text));
    return findConflicts(rules).map(({ a, b, why }) => ({
      file: b.file,
      line: b.line,
      severity: 'warn',
      message: `Conflicts with ${a.file}:${a.line} (${why}): "${clip(redact(a.shown))}" ↔ "${clip(redact(b.shown))}"`,
      hint: 'Keep one rule, or scope each one ("in tests…", "for bots…") so both can hold.',
    }));
  },
};
