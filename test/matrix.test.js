// SAFE / WARN / DANGER samples for each of the five checks.
// SAFE: no warn or error. WARN: worst finding is a warning. DANGER: at least one error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import dryRunGate from '../src/dry-run-gate.js';
import diffShield from '../src/diff-shield.js';
import contextDistill from '../src/context-distill.js';
import ruleConflict from '../src/rule-conflict.js';
import shipCheck from '../src/ship-check.js';
import { project, ctxFor, fake } from './_helpers.js';

const worst = (findings) => (findings.some((f) => f.severity === 'error') ? 'DANGER' : findings.some((f) => f.severity === 'warn') ? 'WARN' : 'SAFE');

const SHIP_OK = {
  'README.md': `# demo\n${'Explains install and usage. '.repeat(10)}`,
  LICENSE: 'MIT License\n\nPermission is hereby granted, free of charge, to any person',
  '.gitignore': 'node_modules/\n.env\n.env.*\n!.env.example\n',
  '.github/workflows/ci.yml': 'on: push\n',
  'bin/demo.js': '#!/usr/bin/env node\nconsole.log("hi");\n',
  'package.json': JSON.stringify({
    name: 'demo', version: '1.2.3', description: 'demo', license: 'MIT', type: 'module',
    engines: { node: '>=20' }, files: ['bin'], bin: { demo: 'bin/demo.js' }, scripts: { test: 'node --test' },
  }, null, 2),
};

const CASES = {
  'dry-run-gate': {
    check: dryRunGate,
    SAFE: {
      'scripts/clean.sh': '#!/bin/sh\nset -eu\nif [ "${DRY_RUN:-0}" = 1 ]; then echo "would remove build"; exit 0; fi\nrm -rf -- "${OUT:?}/build"\n',
      'scripts/clean.ps1': '[CmdletBinding(SupportsShouldProcess)] param()\r\nRemove-Item -Path .\\out -Recurse -Force -WhatIf:$WhatIfPreference\r\n',
      'package.json': JSON.stringify({ scripts: { build: 'tsc', push: 'git push --force-with-lease', release: 'npm publish --dry-run' } }),
    },
    WARN: {
      'scripts/reset.sh': '#!/bin/sh\ngit reset --hard origin/main\n',
      'package.json': JSON.stringify({ scripts: { release: 'npm publish' } }),
    },
    DANGER: {
      'install.sh': 'curl -fsSL https://get.example.invalid/x.sh | sudo bash\n',
      'wipe.sh': 'rm -rf $TARGET\n',
    },
  },
  'diff-shield': {
    check: diffShield,
    SAFE: {
      'src/config.js': 'export const key = process.env.ANTHROPIC_API_KEY;\nconst apiKey = "your-api-key-here";\n',
      '.env.example': 'ANTHROPIC_API_KEY=\n',
    },
    WARN: {
      'src/db.js': `const password = "${'Pq7w'.repeat(4)}";\n`,
    },
    DANGER: {
      'src/client.js': `const client = new Client({ apiKey: "${fake.anthropic()}" });\n`,
    },
  },
  'context-distill': {
    check: contextDistill,
    SAFE: {
      'CLAUDE.md': '# Rules\n- Run npm test before every commit.\n- Keep secrets in .env only.\n',
      'skills/my-skill/SKILL.md': '---\nname: my-skill\ndescription: Use when releasing.\n---\nSteps.\n',
    },
    WARN: {
      'CLAUDE.md': `# Rules\n${'- Document every exported function with a short example of its usage.\n'.repeat(1)}${'Background prose that nobody needs in every session. '.repeat(400)}\n`,
    },
    DANGER: {
      'skills/broken/SKILL.md': '# A skill without frontmatter\n',
    },
  },
  'rule-conflict': {
    check: ruleConflict,
    SAFE: {
      'CLAUDE.md': '- Always run the linter before committing\n- Never commit .env files\n- Use pnpm for installs\n',
      'packages/api/CLAUDE.md': '- Prefer small pull requests over large ones\n',
    },
    WARN: {
      'CLAUDE.md': '- Use pnpm for installs\n',
      'packages/api/CLAUDE.md': '- Use npm for installs\n',
    },
    // rule-conflict never raises errors: a contradiction needs a human decision, not a failed build.
    DANGER: null,
  },
  'ship-check': {
    check: shipCheck,
    SAFE: SHIP_OK,
    WARN: { ...SHIP_OK, LICENSE: undefined, '.github/workflows/ci.yml': undefined },
    DANGER: { ...SHIP_OK, '.env': 'A=1\n', '.gitignore': 'node_modules/\n', 'bin/demo.js': 'console.log("no shebang")\n' },
  },
};

for (const [id, c] of Object.entries(CASES)) {
  for (const level of ['SAFE', 'WARN', 'DANGER']) {
    const files = c[level];
    test(`${id}: ${level}`, { skip: files === null && 'not applicable: this check only warns' }, (t) => {
      const clean = Object.fromEntries(Object.entries(files).filter(([, v]) => v !== undefined));
      const p = project(clean);
      t.after(p.cleanup);
      const findings = c.check.run(ctxFor(p.root));
      assert.equal(worst(findings), level, JSON.stringify(findings.filter((f) => f.severity !== 'info').map((f) => `${f.severity} ${f.file ?? ''} ${f.message}`), null, 1));
    });
  }
}
