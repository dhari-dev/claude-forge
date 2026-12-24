import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSecrets, redact, redactLine, mask } from '../src/redact.js';
import { fake } from './_helpers.js';

test('detects provider keys and never returns the full value', () => {
  for (const [kind, make] of Object.entries(fake)) {
    const value = make();
    const hits = findSecrets(`const k = "${value}";`);
    assert.equal(hits.length, 1, kind);
    assert.ok(!hits[0].masked.includes(value), `${kind} leaked`);
    assert.match(hits[0].masked, /\[REDACTED\]/);
  }
});

test('generic credential assignment is a warning; placeholders are ignored', () => {
  const real = `apiKey: "${'Zq8'.repeat(6)}"`;
  const [hit] = findSecrets(real);
  assert.equal(hit.id, 'generic-assignment');
  assert.equal(hit.severity, 'warn');
  for (const ph of ['"your-api-key-here"', '"${API_TOKEN_VALUE}"', '"process.env.TOKEN_X"', '"xxxxxxxxxxxxxxxx"', '"<paste-your-token>"']) {
    assert.deepEqual(findSecrets(`token = ${ph}`), [], ph);
  }
});

test('a stricter pattern wins over the generic one', () => {
  const hits = findSecrets(`ANTHROPIC_API_KEY="${fake.anthropic()}"`);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, 'anthropic');
});

test('redact masks every secret and keeps CRLF', () => {
  const a = fake.anthropic();
  const g = fake.github();
  const out = redact(`a=${a}\r\nb=${g}\r\nplain`);
  assert.ok(!out.includes(a) && !out.includes(g));
  assert.equal(out.split('\r\n').length, 3);
  assert.ok(out.endsWith('\r\nplain'));
  assert.equal(redactLine('nothing here'), 'nothing here');
});

test('mask hides short values entirely', () => {
  assert.equal(mask('short-secret'), '…[REDACTED]');
  assert.equal(mask('abcdefghijklmnopq'), 'abcd…[REDACTED]');
});
