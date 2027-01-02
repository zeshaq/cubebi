import { readFileSync, mkdirSync, writeFileSync, chmodSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { readDraft } from './view.mjs';
import { validateModelDraft } from '../../platform/dist/modelDraft.js';
import { certifiedQueries } from '../api/certified.mjs';

const [view, path, work, base] = process.argv.slice(2);

function prepare() {
  if (!['sales', 'orders_overview'].includes(view)) throw Error();
  const installed = 'cube/model/views/' + view + '.yml';
  if (base && !/^[a-f0-9]{40}$/.test(base)) throw Error();
  const original = base
    ? execFileSync('git', ['show', base + ':' + installed], { encoding: 'utf8', maxBuffer: 65536 })
    : readFileSync(installed, 'utf8');
  const proposed = readDraft(path);
  let draft;
  try {
    draft = validateModelDraft(original, proposed);
    if (base && (draft.exportYaml !== proposed || !readFileSync(installed).equals(Buffer.from(proposed))))
      throw Error();
  } catch {
    console.error(
      'The file does not match this checkout’s editable view. Validate the draft in the editor and download it again.',
    );
    process.exitCode = 1;
    return;
  }
  const examples = certifiedQueries();
  const names = new Set(draft.previewMembers.map((pair) => pair.draft));
  for (const { file, query } of examples) {
    for (const member of [...query.measures, ...query.dimensions]) {
      if (member.startsWith(view + '.') && !names.has(member)) {
        console.error(
          'Missing ' + member + ' required by ' + file + '. Review the certified query before using this draft.',
        );
        process.exitCode = 1;
      }
    }
  }
  if (process.exitCode) return;
  // Docker's non-root Cube user reads the model through a read-only bind.
  // The enclosing temporary directory stays private to the operator.
  const model = work + '/model';
  mkdirSync(model);
  chmodSync(model, 0o755);
  const copy = (file, content) => {
    writeFileSync(work + '/' + file, content, { flag: 'wx' });
    chmodSync(work + '/' + file, 0o644);
  };
  copy('cube.js', readFileSync('cube/cube.js'));
  for (const dir of ['cubes', 'views']) {
    mkdirSync(model + '/' + dir);
    chmodSync(model + '/' + dir, 0o755);
    for (const entry of readdirSync('cube/model/' + dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.yml')) throw Error();
      const file = 'model/' + dir + '/' + entry.name;
      copy(file, file === 'model/views/' + view + '.yml' ? draft.exportYaml : readFileSync('cube/' + file));
    }
  }
  const { previewMembers, removed, added } = draft;
  writeFileSync(work + '/plan.json', JSON.stringify({ view, previewMembers, added, removed, examples }), {
    flag: 'wx',
  });
  console.log(`Validated ${view} with ${added.length} added and ${removed.length} removed members.`);
}

try {
  prepare();
} catch {
  console.error(
    'Cannot prepare the draft. Use a regular UTF-8 YAML file up to 64 KiB and a built platform in a complete checkout.',
  );
  process.exitCode = 1;
}
