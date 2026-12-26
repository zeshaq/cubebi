import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkReport, generateReport } from '../../scripts/third-party.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'cubebi-third-party-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, content) => writeFileSync(join(root, path), content);
  const lock = (component, packages) => write(`${component}/package-lock.json`, JSON.stringify({ lockfileVersion: 3, packages }));
  for (const component of ['agent', 'docs', 'platform', 'renderer', 'web']) {
    mkdirSync(join(root, component));
    lock(component, { '': { name: `cubebi-${component}`, version: '1.0.0' } });
  }
  return { root, write, lock };
}

test('inventory is stable and excludes registry URLs, credentials and local images', (t) => {
  const { root, write, lock } = fixture(t);
  const digest = 'a'.repeat(64);
  const dependencies = {
    'node_modules/z': {
      version: '1.2.3', dev: true, license: 'MIT OR Apache-2.0',
      resolved: 'https://person:super-secret@registry.private.invalid/z.tgz',
    },
    'node_modules/z/node_modules/@scope/a': { version: '2.0.0' },
    'node_modules/bad-license': { version: '3.0.0', license: 'https://registry.private.invalid/license' },
    'node_modules/link': { version: 'file:../local', link: true },
  };
  lock('web', dependencies);
  lock('agent', { 'node_modules/z': dependencies['node_modules/z'] });
  write('docker-compose.yml', `services:\n  db:\n    image: 'postgres:17@sha256:${digest}'\n  app:\n    image: cubebi-app:local\n  private:\n    image: registry.private.invalid/db:1\n`);
  write('docker-compose.docs.yml', `services:\n  db:\n    image: postgres:17@sha256:${digest} # duplicate\n`);
  write('web/Dockerfile', 'FROM --platform=$BUILDPLATFORM node:22-alpine AS build\nFROM build AS test\nFROM scratch\n');
  write('.env', 'PASSWORD=super-secret');

  const report = generateReport(root);
  lock('web', Object.fromEntries(Object.entries(dependencies).reverse()));
  assert.equal(generateReport(root), report);
  assert.match(report, /\| agent \| \[z\]\(https:\/\/www\.npmjs\.com\/package\/z\) \| 1\.2\.3 \| MIT OR Apache-2\.0 \|/);
  assert.match(report, /\| web \| \[@scope\/a\]\(https:\/\/www\.npmjs\.com\/package\/@scope\/a\) \| 2\.0\.0 \| Unknown \|/);
  assert.match(report, /bad-license.*\| Unknown \|/);
  assert.equal(report.split(`postgres:17@sha256:${digest}`).length, 2);
  assert.ok(report.includes('- `node:22-alpine`'));
  assert.doesNotMatch(report, /registry\.private|super-secret|cubebi-|node_modules|scratch|file:/);
});

test('check detects missing and changed notices and verifies exact license bytes', (t) => {
  const { root, write } = fixture(t);
  const license = 'Fixture license\n';
  const hash = createHash('sha256').update(license).digest('hex');
  assert.deepEqual(checkReport(root), ['THIRD-PARTY.md is missing', 'LICENSE is missing']);

  write('THIRD-PARTY.md', generateReport(root));
  write('LICENSE', license);
  assert.deepEqual(checkReport(root, hash), []);
  assert.deepEqual(checkReport(root), ['LICENSE SHA-256 does not match']);

  write('THIRD-PARTY.md', `${generateReport(root)}\n`);
  write('LICENSE', license.trimEnd());
  assert.deepEqual(checkReport(root, hash), ['THIRD-PARTY.md is out of date', 'LICENSE SHA-256 does not match']);
});

import { checkClient, upstreamAsset, upstreamText } from '../../scripts/check-client-distribution.mjs';

test('shipping checks separate credited dependencies and original CubeBI material from upstream branding', (t) => {
  const { root, write } = fixture(t);
  const dir = join(root, 'cube-docs', 'web');
  mkdirSync(dir, { recursive: true });
  const tracked = ['docs/cloud-vs-core/findings/01-charts.md', 'web/public/cubebi-logo.svg'];
  write('cube-docs/web/third-party-licenses.txt', '@cubejs-client/core Copyright Cube Dev, Inc.');
  write('cube-docs/web/index.html', '<title>CubeBI</title>');
  assert.deepEqual(checkClient(dir, tracked), []);
  assert.equal(upstreamAsset('web/favicon-cube.ico'), true);
  assert.equal(upstreamAsset('images/cube-logo-dark.svg'), true);
  assert.equal(upstreamText('Powered by CubeBI'), false);
  assert.equal(upstreamText('Powered by Cube.js'), true);
  assert.equal(upstreamText('Cube Cloud'), true);
  write('cube-docs/web/index.html', 'https://cube.dev/docs/product');
  write('cube-docs/web/third-party-licenses.txt', '');
  const source = 'docs/cloud-vs-core/source/content.mdx';
  assert.deepEqual(checkClient(dir, [...tracked, source]), [source, join(dir, 'index.html'), 'incomplete browser notices']);
});
