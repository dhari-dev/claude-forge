# Contributing

Thanks for helping. claude-forge stays small on purpose: zero dependencies, plain Node.js ESM, one file per check.

## Setup

```bash
git clone https://github.com/dharialanzi012-maker/claude-forge.git
cd claude-forge
npm test
```

Node.js 20 or newer. Nothing to install.

## Before you open a pull request

```bash
npm test          # all tests must pass
npm run check     # syntax check + claude-forge on itself with --strict
npm run coverage  # keep line coverage near where it is (about 99%)
```

## Rules

- **No dependencies.** Use `node:` modules only. A few lines of code beat a package.
- **Never run code from the scanned folder.** Any new git call goes through `git()` in `src/fs-utils.js`, which applies the hardening. Never use `exec`, `shell: true`, `eval` or `new Function`.
- **Bounded regexes only.** Use `{0,N}` instead of `*` or `+` where a pattern can backtrack, and time it on a 1 MB adversarial line.
- **Never print a secret.** New findings must keep values out of messages; output is redacted as a second line of defense, not the first.
- **Fake secrets in tests are built at runtime** (string concatenation, see `test/_helpers.js`), so the repo itself never contains one and GitHub secret scanning stays quiet.
- **Every bug fix gets a regression test** in `test/regressions.test.js`.
- **Docs follow behavior:** update `README.md`, `README.ar.md`, `docs/checks.md` and `skills/claude-forge/SKILL.md` when a check or option changes.

## Adding a check

1. Create `src/<id>.js` exporting `{ id, title, run(ctx) }`, where `run` returns findings `{ severity: 'error' | 'warn' | 'info', message, file?, line?, column?, hint? }`.
2. Register it in `CHECKS` in `src/cli.js`.
3. Add SAFE / WARN / DANGER cases to `test/matrix.test.js`.
4. Document it in `docs/checks.md` and both READMEs.

`ctx` gives you `root`, `files` (relative, forward slashes), `read(rel)` (text or `null`), `isIgnored(rel)`, and `globalFiles`.

## Reporting security issues

See [SECURITY.md](SECURITY.md). Please don't open public issues for vulnerabilities.
