# Security

claude-forge is meant to be run on folders you did not write: a cloned repo, a downloaded zip, a pull request. This page describes what it protects against and how to report a problem.

## Reporting a vulnerability

Please open a **private** security advisory on GitHub (Security → Report a vulnerability) instead of a public issue. Include the command you ran, a minimal folder that reproduces it, and what you expected. Do not include real secrets; build fake ones.

## Threat model

The scanned folder is untrusted. It may contain hostile file names, symlinks, junctions, huge or binary files, crafted lines meant to make regexes hang, and a hostile `.git/config` or `.gitattributes`.

claude-forge guarantees:

| Guarantee | How |
|---|---|
| No shell, no command injection | Every child process is `execFileSync('git', [...])` with a constant argv; no file name or path ever reaches git's argv. |
| No code from the folder runs | Every git call adds `-c core.fsmonitor=false`, `-c protocol.allow=never`, `--no-pager`, blanks every configured `filter.<name>.clean/smudge/process`, and diffs use `--no-textconv --no-ext-diff`. The environment sets `GIT_NO_LAZY_FETCH=1`, `GIT_TERMINAL_PROMPT=0`, `GIT_OPTIONAL_LOCKS=0`, `GIT_EXTERNAL_DIFF=` . |
| No reads outside the folder | The walk never follows symlinks or junctions, and a file is read only if the walk itself found it, so paths from git output or `package.json` (`../`, absolute, through a junction) are refused. |
| No hangs | All regexes use bounded quantifiers; long lines are checked in 4 KB chunks; `--ignore` globs use a linear-time matcher; files over 1 MB are not read. |
| No secret leaks | Messages, hints, file names, the root path and unreadable folders are redacted before output, in text and `--json`. Parser errors that would quote file content are not echoed. |
| Safe hints | A suggested command quotes file names with POSIX single quotes and `--`, so pasting it can't expand `$(…)`. |
| Safe skill install | `--install-skill` writes only to `~/.claude/skills/claude-forge/SKILL.md`, refuses a symlinked or junctioned destination, and backs up an edited copy with a timestamp. |
| No dependencies | `package.json` has no `dependencies` or `devDependencies`; source imports only `node:` modules. |

## Audit history

Version 0.1.0 went through two independent adversarial reviews before release. Every finding has a regression test in `test/regressions.test.js`:

- `.git/config` code execution via `core.fsmonitor`, diff `textconv`, `filter.*.clean/process` (critical) and partial-clone lazy fetch through `remote.*.uploadpack` (high)
- ReDoS in dry-run-gate, the generic secret pattern and `--ignore` globs
- Token leaks through rule-conflict messages, file names and JSON parse errors
- Reads outside root through junctions and `package.json` `bin` paths
- A diff header spoof (`++ ` lines) that hid later secrets
- Bypasses of dry-run-gate (`-Rf`, `--recursive`, line continuations, padded lines, block comments, comment-only guards)

Also attacked and held: `core.hooksPath`, `include.path` / `includeIf`, `diff.external`, `core.pager`, `core.askPass`, `gpg.program`, `core.alternateRefsCommand`, `core.sshCommand`, filter names with dots, quotes and spaces, a planted `git.exe` in the scanned folder, `core.worktree` pointing outside, Windows device names, and read-denied files and folders.

## Limits

- Secret detection is pattern-based. A clean run does not prove there are no secrets; use a dedicated scanner (gitleaks, trufflehog) for audits.
- If a secret was ever committed, rotate it. Removing it from the file does not remove it from git history.
