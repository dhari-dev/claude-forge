---
name: claude-forge
description: Run claude-forge pre-flight checks on a project before committing, pushing, publishing or declaring work done, and after editing CLAUDE.md, AGENTS.md, .claude rules or a SKILL.md. Catches ungated destructive commands, secrets in pending changes (always redacted), bloated always-loaded context, contradictory instructions and missing ship files (README, LICENSE, .gitignore, CI, package.json bin).
---

# claude-forge

Zero-dependency CLI (Node.js 20+) with five checks. Run it from the project root:

```bash
npx @dhari.skiils/claude-forge --json      # or: claude-forge --json if installed globally (npm i -g @dhari.skiils/claude-forge)
```

## When to run

- Before `git commit`, `git push`, `npm publish`, or telling the user a task is finished.
- After editing `CLAUDE.md`, `AGENTS.md`, `.claude/rules|agents|commands/*.md` or any `SKILL.md`.
- After adding or changing shell, PowerShell, batch, Makefile, CI or `package.json` scripts.

## Read the result

`--json` prints `{ ok, summary: { errors, warnings, infos }, unreadable: [folders], checks: [{ id, crashed, findings: [...] }] }`.
If `unreadable` is not empty, tell the user those folders were not checked.
Each finding has `severity`, `message`, and usually `file`, `line`, `hint`.

| Exit | Meaning | What to do |
|---|---|---|
| 0 | Passed | Continue. Mention the run in the report. |
| 1 | Errors (or warnings with `--strict`) | Fix, re-run, repeat until 0. |
| 2 | Usage error or a check crashed | Fix the command; report a crash as a bug. |

## Fixing by check

- **dry-run-gate** — Put destructive commands behind `--dry-run` / `DRY_RUN` / `-WhatIf`. Replace `git push --force` with `--force-with-lease`. Never pipe `curl` into a shell.
- **diff-shield** — Move the value into `.env` (git-ignored), read it via `process.env`, and tell the user to **rotate** the key: once a secret was in a file, assume it leaked.
- **context-distill** — Shrink always-loaded files: delete duplicate rules, move rarely needed detail into a skill. Fix SKILL.md frontmatter (`name` in kebab-case matching its folder, `description` ≤ 1024 chars).
- **rule-conflict** (warnings only) — Ask the user which rule wins; do not pick silently. Then keep one, or scope both.
- **ship-check** — Add the missing README, LICENSE, `.gitignore` entries (`.env`, `node_modules/`), CI workflow or `package.json` fields.

## Rules

- Never print, log or paste a secret value. claude-forge masks them; keep it that way in your reply.
- Do not use `--ignore` to hide a real finding. Use it only for fixtures, generated or vendored files, and say so.
- Report the exact command you ran and its exit code.

## Options

`[dir]` · `--json` · `--strict` · `--ignore "a/**,*.log"` · `--only diff-shield,ship-check` · `--no-global` (skip `~/.claude/CLAUDE.md`) · `--install-skill`
