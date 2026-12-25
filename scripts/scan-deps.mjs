import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const severities = new Set(['info', 'low', 'moderate', 'high', 'critical']);
const idPattern = /(?:GHSA-[A-Za-z0-9-]+|CVE-\d{4}-\d+)/g;

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function collectIds(value, found) {
  if (typeof value === 'string') {
    for (const match of value.matchAll(idPattern)) found.add(match[0]);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectIds(item, found);
    return;
  }
  if (isObject(value)) {
    for (const item of Object.values(value)) collectIds(item, found);
  }
}

export function decide(report, allowlist) {
  if (!isObject(allowlist) || !Array.isArray(allowlist.critical) ||
      allowlist.critical.some(item => typeof item !== 'string')) {
    throw new Error('Invalid allowlist');
  }
  if (!isObject(report)) throw new Error('Invalid audit report');
  let vulnerabilities = report.vulnerabilities;
  if (vulnerabilities === undefined) {
    if (Object.keys(report).length !== 0) throw new Error('Invalid audit report');
    vulnerabilities = {};
  }
  if (!isObject(vulnerabilities)) throw new Error('Invalid audit report');
  const allowed = new Set(allowlist.critical);
  const blocking = new Set();
  for (const [key, entry] of Object.entries(vulnerabilities)) {
    if (!key || !isObject(entry)) throw new Error('Invalid audit report');
    if (typeof entry.severity !== 'string' || !severities.has(entry.severity)) {
      throw new Error('Invalid audit report');
    }
    if (entry.name !== undefined && (typeof entry.name !== 'string' || !entry.name)) {
      throw new Error('Invalid audit report');
    }
    if (entry.via !== undefined && !Array.isArray(entry.via)) throw new Error('Invalid audit report');
    if (entry.via?.some(item => typeof item !== 'string' && !isObject(item))) {
      throw new Error('Invalid audit report');
    }
    if (entry.severity !== 'critical') continue;
    const name = entry.name ?? key;
    const ids = new Set();
    for (const item of entry.via ?? []) collectIds(item, ids);
    if (allowed.has(name) || allowed.has(key) || [...ids].some(id => allowed.has(id))) continue;
    blocking.add(name);
  }
  const critical = [...blocking].sort();
  return { block: critical.length > 0, critical };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    if (args.length === 1 && args[0] === '--self-test') {
      const report = { vulnerabilities: { 'example-pkg': { name: 'example-pkg', severity: 'critical',
        via: [{ name: 'example-pkg', url: 'https://github.com/advisories/GHSA-xxxx-yyyy', severity: 'critical' }] } } };
      const unlisted = decide(report, { critical: [] });
      const listed = decide(report, { critical: ['GHSA-xxxx-yyyy'] });
      process.exitCode = unlisted.block && unlisted.critical.length === 1 &&
        !listed.block && listed.critical.length === 0 ? 0 : 1;
    } else if (args.length === 2 && args[0] === 'npm') {
      const report = JSON.parse(readFileSync(resolve(args[1]), 'utf8'));
      const allowlist = JSON.parse(readFileSync(
        fileURLToPath(new URL('../tests/operations/audit-allowlist.json', import.meta.url)), 'utf8'));
      const result = decide(report, allowlist);
      console.log(`npm critical: ${result.critical.length}`);
      if (result.block) process.exitCode = 1;
    } else {
      process.exitCode = 1;
    }
  } catch {
    process.exitCode = 1;
  }
}
