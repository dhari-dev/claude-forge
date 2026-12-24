// ship-check: is the project ready to publish (README, LICENSE, .gitignore, CI, package.json, bin)?
import { splitLines } from './fs-utils.js';

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const DEFAULT_TEST = /no test specified/;

function checkPackage(ctx, findings) {
  const text = ctx.read('package.json');
  if (text === null) {
    findings.push({ severity: 'info', message: 'No package.json: npm checks skipped.' });
    return;
  }
  let pkg;
  try { pkg = JSON.parse(text); } catch {
    // The parser's message quotes file content, which may hold a secret: don't echo it.
    findings.push({ file: 'package.json', severity: 'error', message: 'package.json is not valid JSON' });
    return;
  }
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
    findings.push({ file: 'package.json', severity: 'error', message: 'package.json must contain a JSON object' });
    return;
  }
  const add = (severity, message, hint) => findings.push({ file: 'package.json', severity, message, hint });
  if (!pkg.name) add('error', 'Missing "name"');
  if (!pkg.version || !SEMVER.test(pkg.version)) add('error', `"version" is missing or not semver (${pkg.version ?? 'none'})`);
  if (!pkg.description) add('warn', 'Missing "description"', 'npm search and the registry page show it.');
  if (!pkg.license) add('warn', 'Missing "license"');
  if (!pkg.engines?.node) add('warn', 'Missing "engines.node"', 'Declare the oldest Node version you test on.');
  if (pkg.private !== true && !Array.isArray(pkg.files) && ctx.read('.npmignore') === null) {
    add('warn', 'No "files" allow-list or .npmignore: npm would publish the whole folder', 'Add "files": ["bin", "src", ...].');
  }
  const test = pkg.scripts?.test;
  if (!test || DEFAULT_TEST.test(test)) add('warn', 'No real "test" script', 'CI and contributors run npm test.');

  const bins = typeof pkg.bin === 'string' ? { [pkg.name ?? 'bin']: pkg.bin } : pkg.bin ?? {};
  for (const [name, path] of Object.entries(bins)) {
    const rel = String(path).replace(/^\.\//, '');
    const body = ctx.read(rel);
    if (body === null) add('error', `bin "${name}" points to missing file ${rel}`);
    else if (!body.startsWith('#!')) add('error', `bin "${name}" (${rel}) has no shebang`, 'First line: #!/usr/bin/env node');
    else if (body[body.indexOf('\n') - 1] === '\r') {
      add('error', `bin "${name}" (${rel}) has CRLF line endings`, 'Unix runs "node\\r" and fails; add *.js text eol=lf to .gitattributes.');
    }
  }

  if (pkg.license && pkg.license !== 'UNLICENSED') {
    const lic = ctx.files.find((f) => /^(?:LICEN[CS]E|COPYING)(?:\.(?:md|txt))?$/i.test(f));
    const body = lic ? ctx.read(lic) ?? '' : '';
    if (lic && pkg.license === 'MIT' && !/\bMIT\b|Permission is hereby granted, free of charge/i.test(body)) {
      add('warn', `"license" is MIT but ${lic} does not look like the MIT text`);
    }
  }
}

export default {
  id: 'ship-check',
  title: 'Ready to ship',
  run(ctx) {
    const findings = [];
    const has = (re) => ctx.files.find((f) => re.test(f));

    const readme = has(/^README(?:\.[a-z]+)?$/i);
    if (!readme) findings.push({ severity: 'warn', message: 'No README', hint: 'Say what it does, how to install, how to run.' });
    else if ((ctx.read(readme) ?? '').trim().length < 200) findings.push({ file: readme, severity: 'warn', message: 'README is nearly empty' });

    if (!has(/^(?:LICEN[CS]E|COPYING)(?:\.(?:md|txt))?$/i)) findings.push({ severity: 'warn', message: 'No LICENSE file', hint: 'Without one, nobody may legally reuse the code.' });

    const gi = ctx.read('.gitignore');
    const envPresent = ctx.files.some((f) => /(?:^|\/)\.env(?:\.(?!example|sample|template)[^/]*)?$/i.test(f));
    if (gi === null) {
      findings.push({ severity: envPresent ? 'error' : 'warn', message: 'No .gitignore', hint: 'Ignore at least node_modules/ and .env.' });
    } else {
      const lines = splitLines(gi).map((l) => l.trim());
      const covers = (re) => lines.some((l) => re.test(l));
      if (!covers(/^\/?\*?\.env(?:\*|\.\*)?$/)) findings.push({ file: '.gitignore', severity: envPresent ? 'error' : 'warn', message: '.gitignore does not ignore .env', hint: 'Add: .env and .env.* plus !.env.example' });
      if (ctx.read('package.json') !== null && !covers(/^\/?node_modules\/?$/)) findings.push({ file: '.gitignore', severity: 'warn', message: '.gitignore does not ignore node_modules/' });
    }

    if (!has(/^\.github\/workflows\/[^/]+\.ya?ml$/) && !has(/^\.gitlab-ci\.yml$/)) {
      findings.push({ severity: 'warn', message: 'No CI workflow', hint: 'Run the tests on every push (.github/workflows/ci.yml).' });
    }

    checkPackage(ctx, findings);
    return findings;
  },
};
