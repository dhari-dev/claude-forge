<p align="center"><img src="assets/logo.svg" alt="claude-forge" width="560"></p>

<p align="center">
  <a href="https://github.com/dharialanzi012-maker/claude-forge/actions/workflows/ci.yml"><img src="https://github.com/dharialanzi012-maker/claude-forge/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/dependencies-0-brightgreen" alt="zero dependencies">
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license">
</p>

<p align="center">
  Zero-dependency pre-flight checks for Claude Code projects.<br>
  One command before you commit, push or publish.
</p>

<p align="center">
  <a href="README.ar.md">العربية</a> ·
  <a href="docs/checks.md">Check reference</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

---

```bash
npm install -g @dhari.skiils/claude-forge
claude-forge
```

The npm package is **`@dhari.skiils/claude-forge`** (the bare names `claude-forge` and `claude-forge-cli` are taken or too close to existing packages on npm); the command it installs is `claude-forge`.

Or without installing:

```bash
npx @dhari.skiils/claude-forge
```

```text
claude-forge v0.1.0 · /work/my-bot

dry-run-gate     ✖ 1 error   Destructive commands are gated
  ✖ scripts/clean.sh:4  rm -r on /, ~, * or an unquoted variable
      → Use an explicit, quoted path and guard empty variables: rm -rf -- "${DIR:?}/build".
diff-shield      ✖ 1 error   No secrets in pending changes
  ✖ src/config.ts:3:15  Anthropic API key: sk-a…[REDACTED]
      → Move it to .env (git-ignored), rotate the key, and read it via process.env.
context-distill  ✔ passed    Always-loaded context stays lean
rule-conflict    ⚠ 1 warning Instructions do not contradict
ship-check       ✔ passed    Ready to ship

✖ Not ready · 2 errors, 1 warning
```

## The five checks

Full reference with SAFE / WARN / DANGER examples: [docs/checks.md](docs/checks.md).

| Check | What it catches |
|---|---|
| **dry-run-gate** | Destructive commands in `package.json` scripts, `.sh/.ps1/.cmd/.bat`, Makefiles, GitHub workflows and `.claude/settings.json` hooks that have no `--dry-run` / `DRY_RUN` / `-WhatIf` gate: `rm -rf`, `Remove-Item -Recurse`, `rmdir /s`, `git push --force`, `git reset --hard`, `DROP TABLE`, `npm publish`. Any flag spelling counts (`-rf`, `-Rf`, `-fR`, `--recursive`), commands split with a trailing `\` are joined, and a guard word inside a comment does not count. Always an error, gate or not: recursive `rm` on `/`, `~`, `*`, a drive or an unquoted `$VAR`, `Remove-Item -Recurse` on a drive root, `curl … \| sh`, `mkfs` / `format C:`. |
| **diff-shield** | Secrets in staged, unstaged and untracked changes (outside git: the whole tree): Anthropic, OpenAI, GitHub, AWS, Google, Slack, Stripe, Discord tokens, private keys, and hard-coded `apiKey = "…"`. Tracked or un-ignored `.env` files. **Values are always masked** (`sk-a…[REDACTED]`), in text and `--json`. |
| **context-distill** | Token cost of always-loaded context: `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `.claude/rules\|agents\|commands/*.md`, `~/.claude/CLAUDE.md`, and SKILL.md frontmatter. Duplicate rules across files. Broken SKILL.md frontmatter (missing `name`/`description`, not kebab-case, name ≠ folder, description > 1024 chars). |
| **rule-conflict** | Contradictions between instructions, in English and Arabic: "always X" vs "never X" on the same topic, and exclusive choices such as `use npm` vs `use pnpm`, tabs vs spaces, RTL vs LTR. Warnings only: which rule wins is a human decision. |
| **ship-check** | README, LICENSE (and that it matches `"license"`), `.gitignore` covering `.env` and `node_modules/`, a CI workflow, `package.json` name/semver/description/engines/files/test script, and `bin` files that exist, have a shebang and LF endings. |

## Options

| Option | Effect |
|---|---|
| `[dir]` | Project to check (default: current folder) |
| `--json` | Machine-readable report, secrets still redacted |
| `--strict` | Warnings fail the run too (good for CI) |
| `--ignore <globs>` | Skip paths; repeatable or comma-separated: `--ignore "fixtures/**,*.log"` |
| `--only <checks>` | Run a subset: `--only diff-shield,ship-check` |
| `--no-global` | Do not read `~/.claude/CLAUDE.md` |
| `--install-skill` | Copy the bundled skill to `~/.claude/skills/claude-forge/SKILL.md` (an edited copy is backed up to `SKILL.md.<timestamp>.bak`) |

`node_modules`, `.git`, `dist`, `build`, `coverage` and similar folders are always skipped. Symlinks and junctions are not followed; files over 1 MB and binary files are not read (diff-shield reports how many it skipped). Folders that cannot be read are skipped and listed in the output and in `unreadable` in `--json`.

## Safe on untrusted folders

claude-forge never runs a shell and never runs code from the folder it scans. Every git call disables what a hostile `.git/config` could use to run commands (`core.fsmonitor`, `filter.*.clean/process`, diff `textconv`, external diff, partial-clone lazy fetch), reads only files its own walk found (no junction or `../` escapes), and masks secrets in messages, hints, file names and `--json`. Threat model and audit history: [SECURITY.md](SECURITY.md).

**Exit codes:** `0` pass · `1` errors (or warnings with `--strict`) · `2` usage error or a crashed check.

## Use it with Claude Code

```bash
claude-forge --install-skill
```

Claude then runs `claude-forge --json` before it commits, pushes or says a task is done, fixes what it finds and re-runs until the exit code is 0.

In CI:

```yaml
- run: npx @dhari.skiils/claude-forge --strict --no-global
```

## Develop

```bash
npm test          # node:test, no dependencies
npm run check     # syntax check + claude-forge on itself, strict
npm run coverage  # node:test with built-in coverage
```

Node.js 20 or newer. CI runs on Windows (Node.js 20, 22 and 24); the code uses only portable Node.js APIs.

---

<div dir="rtl">

## بالعربي

**claude-forge** أداة سطر أوامر بدون أي تبعيات، تفحص مشروعك قبل الـ commit أو الـ push أو النشر:

- **dry-run-gate**: أوامر الحذف والتدمير لازم يكون معها وضع تجربة (`--dry-run` أو `-WhatIf`).
- **diff-shield**: يدوّر على المفاتيح السرية في التعديلات، ويخفيها دايم وما يطبعها كاملة.
- **context-distill**: يحسب كم توكن تكلّف ملفات `CLAUDE.md` والمهارات، ويطلّع التكرار.
- **rule-conflict**: يكشف التعليمات المتناقضة، بالعربي والإنجليزي.
- **ship-check**: يتأكد إن README وLICENSE و`.gitignore` والـ CI و`package.json` جاهزة.

التشغيل: `npx @dhari.skiils/claude-forge`، ولتثبيت المهارة في Claude Code: `claude-forge --install-skill`.

الدليل العربي الكامل: [README.ar.md](README.ar.md)

</div>

---

MIT License. Community project, not affiliated with or endorsed by Anthropic.
