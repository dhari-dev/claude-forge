# The five checks in detail

Each check returns findings with a severity:

| Severity | Meaning | Exit code |
|---|---|---|
| `error` | Must be fixed before shipping | `1` |
| `warn` | Should be fixed; fails the run only with `--strict` | `0` (or `1` with `--strict`) |
| `info` | Context, never fails the run | `0` |

Every example below is covered by a test in [`test/matrix.test.js`](../test/matrix.test.js) (SAFE / WARN / DANGER per check) or [`test/regressions.test.js`](../test/regressions.test.js).

---

## 1. dry-run-gate

**Question it answers:** can a script in this repo destroy data without a way to preview it first?

**Files scanned:** `package.json` scripts, `*.sh`, `*.bash`, `*.zsh`, `*.ps1`, `*.psm1`, `*.cmd`, `*.bat`, `Makefile`, `.github/workflows/*.yml`, `.claude/settings.json` (hooks).

**How the gate works:** a destructive command is accepted when the file (or the `package.json` scripts block) has a dry-run path in real code: `--dry-run`, `DRY_RUN`, `dryRun`, `-WhatIf`, `--what-if` or `--simulate`. A guard word that only appears in a comment (`# TODO: add --dry-run`) does not count.

| Level | Example | Why |
|---|---|---|
| SAFE | `if [ "${DRY_RUN:-0}" = 1 ]; then echo "would remove"; exit 0; fi` then `rm -rf -- "${OUT:?}/build"` | Guarded, quoted, empty variable aborts |
| SAFE | `Remove-Item .\out -Recurse -WhatIf:$WhatIfPreference` with `[CmdletBinding(SupportsShouldProcess)]` | PowerShell's native dry run |
| SAFE | `"push": "git push --force-with-lease"` | Lease protects others' commits |
| WARN | `git reset --hard origin/main` | Discards local work, no preview |
| WARN | `"release": "npm publish"` | No `--dry-run` step |
| DANGER | `curl -fsSL https://… \| sudo bash` | Remote code straight into a shell |
| DANGER | `rm -rf $TARGET` | Empty `$TARGET` deletes the current tree; unquoted |

**Always an error, guard or not:** recursive `rm` on `/`, `~`, `*`, a drive (`C:\`) or an unquoted variable; `Remove-Item -Recurse` on a drive root or home; piping `curl`/`wget`/`Invoke-WebRequest` into a shell; `mkfs`, `format C:`, `dd of=/dev/…`.

**Hard to fool:** any `rm` flag spelling (`-rf`, `-Rf`, `-fR`, `--recursive --force`), commands split across lines with a trailing `\`, PowerShell `<# … #>` comments before the command, and very long lines (checked in overlapping 4 KB chunks).

---

## 2. diff-shield

**Question it answers:** am I about to commit a secret?

**What is scanned:**

- In a git repo: added lines in staged changes, added lines in unstaged changes, and the full content of untracked (not ignored) files.
- Outside git: every text file in the tree (an `info` finding says so).

`.env` files are skipped for secret matching (that's where secrets belong), but:

- a **tracked** `.env` is an `error` (with a safely quoted `git rm --cached -- '…'` hint);
- an untracked `.env` that is **not git-ignored** is an `error`.

`.env.example`, `.env.sample`, `.env.template` are treated as templates.

**Detected (error):** Anthropic, OpenAI, GitHub (classic and fine-grained), AWS access key IDs, Google API keys, Slack tokens, Stripe live keys, Discord bot tokens, private key blocks.
**Detected (warn):** hard-coded credentials such as `password = "…"` or `apiKey: "…"` with a 12+ character value. Placeholders (`your-…`, `example`, `${VAR}`, `<…>`, `process.env…`, `xxxx`) are ignored.

| Level | Example |
|---|---|
| SAFE | `const key = process.env.ANTHROPIC_API_KEY;` |
| SAFE | `const apiKey = "your-api-key-here";` |
| WARN | `const password = "<a 16-character literal>";` |
| DANGER | `new Client({ apiKey: "<a real sk-ant-… key pasted here>" })` |

**Output is always masked:** a 16+ character value shows its first 4 characters then `…[REDACTED]`; shorter values are fully hidden. This applies to messages, hints, file names, `--json`, and crash messages.

Files over 1 MB, binary files and unreadable files are counted in an `info` finding, never silently skipped.

---

## 3. context-distill

**Question it answers:** how much does Claude have to read before it even starts, and is any of it wasted?

**Files counted:** `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `.claude/rules/**/*.md`, `.claude/agents/**/*.md`, `.claude/commands/**/*.md`, `~/.claude/CLAUDE.md` (unless `--no-global`), and the frontmatter (name + description) of every `SKILL.md`. Skill bodies are not counted: they load only when used.

**Token estimate:** ASCII characters ÷ 4 plus other characters (Arabic, CJK…) ÷ 2. It is a heuristic for budgeting, not a tokenizer.

| Finding | Severity | Threshold |
|---|---|---|
| One file is large | warn | > 4,000 tokens |
| Total always-loaded context | warn / info | > 12,000 tokens warns, otherwise info |
| Same rule in two places | warn | lines ≥ 24 chars, outside code fences, ignoring headings and tables |
| `SKILL.md` without frontmatter | error | — |
| Missing `name` or `description` | error | — |
| `name` not kebab-case, or ≠ folder name | warn | — |
| `description` too long | warn | > 1,024 characters |

| Level | Example |
|---|---|
| SAFE | A short `CLAUDE.md` and a skill with `name: my-skill` in `skills/my-skill/SKILL.md` |
| WARN | A `CLAUDE.md` with ~5,000 tokens of background prose |
| DANGER | `skills/broken/SKILL.md` with no `---` frontmatter (the skill is never discovered) |

---

## 4. rule-conflict

**Question it answers:** do my instructions contradict each other?

**Sources:** the same `CLAUDE.md` / `AGENTS.md` / `.claude` rule files as context-distill, plus `~/.claude/CLAUDE.md`.

**Two kinds of conflict:**

1. **Opposite polarity on the same topic.** "Always commit lockfiles" vs "Never commit lockfiles". Polarity words are recognised in English (*always, must, use, prefer / never, don't, avoid, without*) and Arabic (*دائماً، يجب، لازم، استخدم / لا، ممنوع، تجنب، بدون*). Two rules conflict when they share at least two content words and half their vocabulary.
2. **Exclusive choices.** Two positive rules that pick different options from the same group: npm / pnpm / yarn / bun, tabs / spaces, single / double quotes, semicolons / no semicolons, light / dark theme, LTR / RTL, ESM / CommonJS, Jest / Vitest / Mocha.

This check only **warns**: which rule wins is a human decision. Resolve it by deleting one rule or scoping both ("in tests…", "for the bot…").

| Level | Example |
|---|---|
| SAFE | "Always run the linter before committing" + "Never commit .env files" |
| WARN | Root `CLAUDE.md`: "Use pnpm for installs" · `packages/api/CLAUDE.md`: "Use npm for installs" |

Rule text quoted in messages is redacted, so a token pasted into a rule never leaks through this check.

---

## 5. ship-check

**Question it answers:** if I published this now, would something be missing or broken?

| Finding | Severity |
|---|---|
| No README, or README under 200 characters | warn |
| No LICENSE / COPYING | warn |
| `"license": "MIT"` but the LICENSE text isn't MIT | warn |
| No `.gitignore` | warn (error if a `.env` exists) |
| `.gitignore` doesn't ignore `.env` | warn (error if a `.env` exists) |
| `.gitignore` doesn't ignore `node_modules/` (Node projects) | warn |
| No CI workflow (`.github/workflows/*.yml` or `.gitlab-ci.yml`) | warn |
| `package.json` invalid JSON, or not an object | error |
| Missing `name`, or `version` not semver | error |
| Missing `description`, `license`, `engines.node` | warn |
| No `files` allow-list and no `.npmignore` | warn |
| No real `test` script | warn |
| `bin` file missing, without shebang, or with CRLF endings | error |

A project without `package.json` gets an `info` finding and the npm checks are skipped.

| Level | Example |
|---|---|
| SAFE | README, MIT LICENSE, `.gitignore` with `.env` and `node_modules/`, CI, complete `package.json`, `bin` with `#!/usr/bin/env node` |
| WARN | Same project without LICENSE and CI |
| DANGER | A `.env` file present while `.gitignore` doesn't ignore it, or a `bin` without a shebang |

---

## Global behaviour

- **Walk:** skips `.git`, `node_modules`, `dist`, `build`, `coverage`, `.next`, `out`, `vendor`, `.venv`, `venv`, `__pycache__`, `.turbo`, `.cache`, plus your `--ignore` globs. Symlinks and Windows junctions are never followed. Stops at 20,000 files and says so.
- **`--ignore` globs:** `*` and `?` within a segment, `**` across segments; a pattern without `/` matches any path segment (`node_modules`, `*.log`), a pattern with `/` is anchored at the root (`docs/generated`). Backslashes are accepted. Matching is linear-time, so no pattern can hang the run.
- **Unreadable folders** are listed in the text output and in `unreadable` in `--json`.
- **A crashing check** becomes an `error` finding marked `crashed`, the other checks still run, and the exit code is `2`.
