// context-distill: how much always-loaded context (CLAUDE.md, rules, skill metadata) a project costs,
// plus duplicated lines and broken SKILL.md frontmatter.
import { splitLines } from './fs-utils.js';

export const CONTEXT_FILE = /(?:^|\/)(?:CLAUDE(?:\.local)?\.md|AGENTS\.md)$|(?:^|\/)\.claude\/(?:rules|agents|commands)\/.+\.md$/i;
export const SKILL_FILE = /(?:^|\/)SKILL\.md$/i;
const FILE_WARN_TOKENS = 4000;
const TOTAL_WARN_TOKENS = 12000;
const DESCRIPTION_MAX = 1024;

// shortcut: chars/4 for ASCII and ~1 token per 2 other chars (Arabic, CJK); swap in a real tokenizer if numbers matter.
export function estimateTokens(text) {
  let ascii = 0;
  let other = 0;
  for (const ch of text) {
    if (ch.charCodeAt(0) < 128) ascii++;
    else other++;
  }
  return Math.ceil(ascii / 4 + other / 2);
}

/** Minimal YAML frontmatter reader: top-level `key: value` pairs, quoted values and `>`/`|` blocks. */
export function parseFrontmatter(text) {
  const lines = splitLines(text);
  if (lines[0]?.trim() !== '---') return null;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (end === -1) return null;
  const data = {};
  for (let i = 1; i < end; i++) {
    const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i] ?? '');
    if (!m) continue;
    let value = m[2].trim();
    if (/^[>|][-+]?$/.test(value)) {
      const block = [];
      while (i + 1 < end && /^\s+\S|^\s*$/.test(lines[i + 1] ?? '')) block.push((lines[++i] ?? '').trim());
      value = block.join(' ').trim();
    } else value = value.replace(/^(["'])(.*)\1$/, '$2');
    data[m[1]] = value;
  }
  return { data, bodyStart: end + 1 };
}

const normalize = (l) => l.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

export default {
  id: 'context-distill',
  title: 'Always-loaded context stays lean',
  run(ctx) {
    const findings = [];
    const docs = [
      ...ctx.globalFiles.map((g) => ({ file: g.label, text: g.text, skill: false })),
      ...ctx.files.filter((f) => CONTEXT_FILE.test(f) || SKILL_FILE.test(f))
        .map((f) => ({ file: f, text: ctx.read(f), skill: SKILL_FILE.test(f) }))
        .filter((d) => d.text !== null),
    ];
    if (!docs.length) return [{ severity: 'info', message: 'No CLAUDE.md, AGENTS.md, .claude rules or SKILL.md files found.' }];

    let total = 0;
    const seen = new Map();
    const sizes = [];
    for (const { file, text, skill } of docs) {
      if (skill) {
        const fm = parseFrontmatter(text);
        const folder = file.split('/').slice(-2, -1)[0];
        if (!fm) {
          findings.push({ file, line: 1, severity: 'error', message: 'SKILL.md has no YAML frontmatter (--- name / description ---)', hint: 'Without it the skill is never discovered.' });
          continue;
        }
        const { name, description } = fm.data;
        if (!name) findings.push({ file, line: 1, severity: 'error', message: 'SKILL.md frontmatter is missing "name"' });
        else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) findings.push({ file, line: 1, severity: 'warn', message: `Skill name "${name}" is not kebab-case` });
        else if (folder && folder !== name && folder !== '.') findings.push({ file, line: 1, severity: 'warn', message: `Skill name "${name}" does not match its folder "${folder}"` });
        if (!description) findings.push({ file, line: 1, severity: 'error', message: 'SKILL.md frontmatter is missing "description"', hint: 'The description is what decides when the skill triggers.' });
        else if (description.length > DESCRIPTION_MAX) findings.push({ file, line: 1, severity: 'warn', message: `Skill description is ${description.length} chars (limit ${DESCRIPTION_MAX})`, hint: 'It is loaded every session; move detail into the body.' });
        // Only the frontmatter is always in context; the body loads on use.
        total += estimateTokens(`${name ?? ''} ${description ?? ''}`);
        continue;
      }

      const tokens = estimateTokens(text);
      total += tokens;
      sizes.push({ file, tokens });
      if (tokens > FILE_WARN_TOKENS) {
        findings.push({ file, severity: 'warn', message: `~${tokens} tokens loaded every session (threshold ${FILE_WARN_TOKENS})`, hint: 'Move rarely needed detail into a skill or a linked doc.' });
      }
      let inFence = false;
      splitLines(text).forEach((raw, i) => {
        if (/^\s*(?:```|~~~)/.test(raw)) inFence = !inFence;
        const n = normalize(raw);
        if (inFence || n.length < 24 || /^#|^\|/.test(n)) return;
        const prev = seen.get(n);
        if (prev) {
          findings.push({ file, line: i + 1, severity: 'warn', message: `Duplicate rule (also at ${prev.file}:${prev.line})`, hint: 'Keep one copy; duplicates cost tokens and drift apart.' });
        } else seen.set(n, { file, line: i + 1 });
      });
    }

    const top = sizes.sort((a, b) => b.tokens - a.tokens).slice(0, 3).map((s) => `${s.file} ~${s.tokens}`).join(', ');
    findings.push({
      severity: total > TOTAL_WARN_TOKENS ? 'warn' : 'info',
      message: `Always-loaded context ≈ ${total} tokens across ${docs.length} file(s)${top ? ` (largest: ${top})` : ''}`,
    });
    return findings;
  },
};
