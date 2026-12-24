// Shared fixtures. Fake secrets are assembled at runtime so this repo never contains one.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { buildContext } from '../src/cli.js';

export const fake = {
  anthropic: () => ['sk', 'ant', 'api03', 'Q'.repeat(40)].join('-'),
  github: () => `ghp_${'a1B2'.repeat(9)}`,
  aws: () => `AKIA${'ABCDEFGHIJKLMNOP'}`,
  privateKey: () => ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' '),
};

export function project(files) {
  const root = mkdtempSync(join(tmpdir(), 'claude-forge-'));
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, body);
  }
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

export const ctxFor = (root, opts = {}) => buildContext(root, { ignore: [], global: false, ...opts });
