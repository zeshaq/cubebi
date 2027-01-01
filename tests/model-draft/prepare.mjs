import {
  constants,
  openSync,
  fstatSync,
  readFileSync,
  closeSync,
  mkdirSync,
  writeFileSync,
  chmodSync,
  readdirSync,
} from 'node:fs';
import { validateModelDraft } from '../../platform/dist/modelDraft.js';
import { certifiedQueries } from '../api/certified.mjs';

const [view, path, work] = process.argv.slice(2);

function readDraft() {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < 1 || stat.size > 65536) throw Error();
    return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(fd));
  } finally {
    closeSync(fd);
  }
}

function prepare() {
  if (!['sales', 'orders_overview'].includes(view)) throw Error();
  const original = readFileSync('cube/model/views/' + view + '.yml', 'utf8');
  const proposed = readDraft();
  let draft;
  try {
    draft = validateModelDraft(original, proposed);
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
