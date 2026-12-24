# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-25

First release.

### Added
- Five checks: `dry-run-gate`, `diff-shield` (with secret redaction), `context-distill`, `rule-conflict`, `ship-check`.
- Options: `[dir]`, `--json`, `--strict`, `--ignore`, `--only`, `--no-global`, `--install-skill`, `--help`, `--version`.
- Claude Code skill in `skills/claude-forge/SKILL.md`.
- CI on Linux, macOS and Windows with Node.js 20, 22 and 24.
- Docs: English and Arabic README, check reference, security policy.

### Security
- Hardened against hostile repositories: git config command execution, junction escapes, ReDoS, and secret leaks in output. See [SECURITY.md](SECURITY.md).

### Notes
- Published on npm as `claude-forge-cli`; the installed command is `claude-forge`.
