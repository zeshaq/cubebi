#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Version-specific package.json declarations missing from the npm lockfiles.
const declarations = JSON.parse(readFileSync(new URL('./package-licenses.json', import.meta.url), 'utf8'));
const components = ['agent', 'docs', 'platform', 'renderer', 'web'];
const licenseHash = 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30';
const packageName = /^(?:@[a-z\d][a-z\d._-]*\/)?[a-z\d][a-z\d._-]*$/i;
const versionPattern = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;
const licensePattern = /^[\w.+() -]+$/;
const imagePin = /^(?<name>[a-z\d][a-z\d._-]*(?:\/[a-z\d][a-z\d._-]*)*)(?<tag>:[\w][\w.-]*)?(?<digest>@sha256:[a-f\d]{64})?$/;
const publicRegistries = new Set(['docker.io', 'ghcr.io', 'quay.io', 'gcr.io', 'mcr.microsoft.com', 'registry.k8s.io', 'public.ecr.aws']);

function read(root, path) {
  return readFileSync(join(root, path), 'utf8');
}

function packageRows(root, component) {
  const lock = JSON.parse(read(root, `${component}/package-lock.json`));
  if (lock.lockfileVersion !== 3 || !lock.packages) {
    throw new Error(`Expected npm lockfile v3 for ${component}`);
  }
  const rows = [];
  for (const [path, entry] of Object.entries(lock.packages)) {
    const marker = `/${path}`.lastIndexOf('/node_modules/');
    if (marker < 0 || entry.link) continue;
    const name = entry.name ?? path.slice(marker + 'node_modules/'.length);
    if (typeof name !== 'string' || !packageName.test(name) ||
        typeof entry.version !== 'string' || !versionPattern.test(entry.version)) continue;
    const declared = entry.license ?? declarations[name + '@' + entry.version];
    const license = typeof declared === 'string' && licensePattern.test(declared) &&
      !/^(?:SEE LICEN[CS]E IN\b|UNLICENSED$)/i.test(declared.trim()) ? declared.trim() : '';
    rows.push(`| ${component} | [${name}](https://www.npmjs.com/package/${name}) | ${entry.version} | ${license || 'Unknown'} |`);
  }
  return rows;
}

function imageRows(root) {
  const images = new Set();
  function scan(source, pattern) {
    for (const [, value] of source.matchAll(pattern)) {
      const match = imagePin.exec(value);
      if (!match) continue;
      const { name, tag, digest } = match.groups;
      const parts = name.split('/');
      const registry = parts[0];
      if (parts.length > 1 && (registry.includes('.') || registry === 'localhost') && !publicRegistries.has(registry)) continue;
      if ((!tag && !digest) || tag === ':local' || parts.at(-1).startsWith('cubebi-')) continue;
      images.add(value);
    }
  }

  const entries = readdirSync(root, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && /^docker-compose.*\.yml$/.test(entry.name)) {
      scan(read(root, entry.name), /^\s*image:\s*["']?([^\s"'#]+)["']?\s*(?:#.*)?$/gm);
    }
    if (!entry.isDirectory() || !/^[a-z][a-z\d-]*$/.test(entry.name)) continue;
    for (const file of readdirSync(join(root, entry.name), { withFileTypes: true })) {
      if (file.isFile() && /^Dockerfile(?:\.[\w.-]+)?$/.test(file.name)) {
        scan(read(root, `${entry.name}/${file.name}`), /^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)/gim);
      }
    }
  }
  return [...images].sort().map((image) => `- \`${image}\``);
}

export function generateReport(root) {
  const packages = [...new Set(components.flatMap((component) => packageRows(root, component)))].sort();
  return [
    '# Third-party inventory', '',
    'CubeBI is distributed under the Apache License 2.0 in LICENSE. Its dependencies retain their own terms.', '',
    'The browser bundle includes notices at /third-party-licenses.txt. Retain those notices and the license and copyright files in the distributed images.', '',
    'This inventory covers build, development, optional and runtime packages in the five npm lockfiles. Missing declarations are supplemented from the exact installed package manifests. The image list covers public image pins in the Compose files and Dockerfiles. Review individual image contents and any additional deployment components before redistribution.', '',
    '## npm packages', '',
    '| Component | Package | Version | License |', '| --- | --- | --- | --- |',
    ...packages, '', '## Container images', '', ...imageRows(root), '',
  ].join('\n');
}

function checkFile(root, path, matches, mismatch) {
  try {
    return matches(readFileSync(join(root, path))) ? [] : [mismatch];
  } catch (error) {
    if (error.code === 'ENOENT') return [`${path} is missing`];
    throw error;
  }
}

export function checkReport(root, expectedHash = licenseHash) {
  const report = Buffer.from(generateReport(root));
  return [
    ...checkFile(root, 'THIRD-PARTY.md', (contents) => contents.equals(report), 'THIRD-PARTY.md is out of date'),
    ...checkFile(root, 'LICENSE', (contents) => createHash('sha256').update(contents).digest('hex') === expectedHash, 'LICENSE SHA-256 does not match'),
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const args = process.argv.slice(2);
  try {
    if (args.length === 0) {
      process.stdout.write(generateReport(root));
    } else if (args.length === 1 && args[0] === '--check') {
      const errors = checkReport(root);
      for (const error of errors) console.error(error);
      if (errors.length) process.exitCode = 1;
    } else {
      console.error('Usage: node scripts/third-party.mjs [--check]');
      process.exitCode = 2;
    }
  } catch {
    console.error('Could not read the third-party inventory inputs.');
    process.exitCode = 1;
  }
}
