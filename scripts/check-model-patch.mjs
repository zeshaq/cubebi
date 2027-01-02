import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  closeSync, constants, fstatSync, mkdtempSync, openSync, readSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateModelDraft } from '../platform/dist/modelDraft.js';
import { cleanHead, createModelBranch } from './model-branch.mjs';
import { modelFingerprint } from '../platform/dist/modelReview.js';
import { modelPatch } from '../web/client/src/pages/modelPatch.js';

const maxYaml = 64 * 1024;
const marker = '\\ No newline at end of file';

function readText(path, limit) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || !stat.size || stat.size > limit) throw Error();
    // Bound the read even if the file grows after fstat. Probe one byte past EOF.
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset);
      if (!count) break;
      offset += count;
    }
    if (offset !== stat.size) throw Error();
    const data = bytes.subarray(0, offset);
    if (data.includes(0)) throw Error();
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
  } finally {
    closeSync(fd);
  }
}

function proposedText(patch, start) {
  // Split only on LF. A CR belongs to the model, even immediately before LF.
  const parts = [];
  let size = 0;
  while (start < patch.length) {
    const end = patch.indexOf('\n', start);
    if (end < 0) throw Error();
    const prefix = patch[start];
    if (prefix !== ' ' && prefix !== '+' && prefix !== '-') throw Error();
    const line = patch.slice(start + 1, end);
    start = end + 1;
    const unterminated = patch.startsWith(marker + '\n', start);
    if (unterminated) start += marker.length + 1;
    if (prefix === '-') continue;
    size += Buffer.byteLength(line) + (unterminated ? 0 : 1);
    if (size > maxYaml) throw Error();
    parts.push(line);
    if (!unterminated) parts.push('\n');
  }
  return parts.join('');
}

export function readReviewPatch(path) {
  try {
    const patch = readText(path, 400 * 1024);
    const header = /^diff --git a\/cube\/model\/views\/(sales|orders_overview)\.yml /.exec(patch);
    if (!header) throw Error();
    const view = header[1];
    const original = readText(new URL('../cube/model/views/' + view + '.yml', import.meta.url), maxYaml);
    let start = 0;
    for (let i = 0; i < 4; i++) {
      start = patch.indexOf('\n', start) + 1;
      if (!start) throw Error();
    }
    const proposed = proposedText(patch, start);
    // Regeneration checks both paths, the full hunk header, old side, markers and edit order.
    if (modelPatch(view, original, proposed) !== patch) throw Error();
    const { exportYaml } = validateModelDraft(original, proposed);
    if (exportYaml !== proposed) throw Error();
    return { view, original, exportYaml };
  } catch {
    throw new Error('Cannot read or validate the model patch. Download a fresh patch for this checkout.');
  }
}

async function check({ view, exportYaml }) {
  const dir = mkdtempSync(join(tmpdir(), 'model-patch-'));
  const handlers = new Map();
  try {
    const file = join(dir, view + '.yml');
    writeFileSync(file, exportYaml, { flag: 'wx', mode: 0o600 });
    const checker = fileURLToPath(new URL('./check-model-draft.sh', import.meta.url));
    const child = spawn(checker, [view, file], { stdio: ['ignore', 'inherit', 'inherit'] });
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      const forward = () => child.kill(signal);
      handlers.set(signal, forward);
      process.on(signal, forward);
    }
    const [status] = await once(child, 'close');
    return status ?? 1;
  } finally {
    for (const [signal, forward] of handlers) process.off(signal, forward);
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const usage = 'Usage: node scripts/check-model-patch.mjs FILE.patch [--branch PUBLISHED_FINGERPRINT]';
  const branch = process.argv.length === 5 && process.argv[3] === '--branch';
  if (process.argv.length !== 3 && !branch) {
    console.error(usage);
    process.exitCode = 2;
  } else if (process.argv[2] === '--help') {
    console.log(usage);
  } else {
    try {
      const root = fileURLToPath(new URL('../', import.meta.url));
      const patch = readReviewPatch(process.argv[2]);
      const fingerprint = modelFingerprint(patch.view, patch.original, patch.exportYaml);
      if (branch && fingerprint !== process.argv[4]) throw Error();
      const base = branch && cleanHead(root);
      process.exitCode = await check(patch);
      if (process.exitCode) console.error('Model draft check failed.');
      else {
        console.log('Verified model fingerprint ' + fingerprint);
        if (branch) {
          const { branch: name, commit } = createModelBranch(root, base, patch, fingerprint);
          console.log('Created local branch ' + name + ' at ' + commit + '. Inspect it before opening a pull request.');
        }
      }
    } catch {
      console.error('Check the patch, matching checkout and built platform.');
      if (branch) console.error('Check the published fingerprint, clean Git status, identity, secret scan and existing branch names.');
      process.exitCode = 1;
    }
  }
}
