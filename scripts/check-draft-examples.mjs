// Offline operator tool. Keep the configuration and its diagnostics local.
// Report only counts and missing public fields from the original view.
import { readFileSync } from 'node:fs';
import { readDraft } from '../tests/model-draft/view.mjs';

const views = ['sales', 'orders_overview'];
const usage = 'Usage: node scripts/check-draft-examples.mjs {sales|orders_overview} FILE.yml AGENTS_DIR';

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage + '\nCheck local certified queries against a downloaded view. No database or provider is used.');
    return 0;
  }
  const [view, path, root] = args;
  if (args.length !== 3 || !views.includes(view) || !path || !root) {
    console.error(usage);
    return 2;
  }

  let tools;
  try {
    tools = await Promise.all([
      import('../platform/dist/modelDraft.js'),
      import('../agent/dist/src/config.js'),
      import('../agent/dist/test/certified-dependencies.js'),
    ]);
  } catch {
    console.error('Build the platform and agent first. See Check local certified queries in the model guide.');
    return 2;
  }
  const [{ validateModelDraft }, { loadAgentConfig }, { dependencies }] = tools;
  const available = new Set();
  const removed = new Set();
  try {
    for (const name of views) {
      const original = readFileSync(new URL('../cube/model/views/' + name + '.yml', import.meta.url), 'utf8');
      const model = validateModelDraft(original, name === view ? readDraft(path) : original);
      for (const { draft } of model.previewMembers) available.add(draft);
      for (const member of model.removed) removed.add(member);
    }
  } catch {
    console.error('Cannot validate this draft. Use the matching view and a regular UTF-8 YAML file up to 64 KiB.');
    return 1;
  }

  const config = loadAgentConfig(root);
  if (config.state !== 'ready') {
    console.error('Cannot read a valid agent configuration. Check the directory and files locally.');
    return 1;
  }

  const examples = config.certified_queries;
  const missing = new Map();
  let checked = 0;
  let unknown = 0;
  for (const item of examples) {
    // Include all audiences. Conditions restrict selection at runtime.
    const fields = dependencies(item);
    if (!fields?.length) continue;
    checked++;
    let unrecognized = false;
    for (const field of fields) {
      if (available.has(field)) continue;
      if (removed.has(field)) missing.set(field, (missing.get(field) ?? 0) + 1);
      else unrecognized = true;
    }
    if (unrecognized) unknown++;
  }
  console.log(`Checked ${checked} of ${examples.length} certified queries.`);
  if (examples.length === 0) console.error('No certified queries found.');
  if (checked < examples.length) console.error(`Queries requiring manual review: ${examples.length - checked}.`);
  for (const field of [...missing.keys()].sort()) {
    console.error(`Missing ${field} (used by ${missing.get(field)}).`);
  }
  if (unknown) console.error(`Queries with other unknown fields: ${unknown}. Review the local files.`);
  return checked > 0 && checked === examples.length && !missing.size && !unknown ? 0 : 1;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch {
  // Parser diagnostics can contain file paths, names, instructions or filter values.
  console.error('Could not check the local examples. Review the configuration and draft locally.');
  process.exitCode = 1;
}
