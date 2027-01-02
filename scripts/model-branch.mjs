// A local handoff only. The fingerprint is compared with the trusted editor
// screen by the operator. It is not a signature or a Git permission.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { modelFingerprint } from '../platform/dist/modelReview.js';

function git(cwd, args, options = {}) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...options });
}

export function cleanHead(root) {
  if (git(root, ['status', '--porcelain', '--untracked-files=normal'])) throw Error('Use a clean checkout');
  return git(root, ['rev-parse', '--verify', 'HEAD']).trim();
}

// Use a private index. Leave HEAD, the developer's index and checkout untouched.
// No remote, branch name or path is read from the downloaded file.
export function createModelBranch(root, base, { view, original, exportYaml }, expected) {
  if (!['sales', 'orders_overview'].includes(view) || modelFingerprint(view, original, exportYaml) !== expected)
    throw Error('Candidate does not match');
  const file = 'cube/model/views/' + view + '.yml';
  if (cleanHead(root) !== base || git(root, ['show', base + ':' + file]) !== original)
    throw Error('Base changed');
  const dir = mkdtempSync(join(tmpdir(), 'model-branch-'));
  try {
    const candidate = join(dir, view + '.yml');
    writeFileSync(candidate, exportYaml, { flag: 'wx', mode: 0o600 });
    execFileSync('./scripts/check-secrets.sh', ['--allow-no-env', candidate], { cwd: root, stdio: 'pipe' });
    const env = { ...process.env, GIT_INDEX_FILE: join(dir, 'index') };
    git(root, ['read-tree', base], { env });
    const blob = git(root, ['hash-object', '-w', '--stdin'], { input: exportYaml }).trim();
    git(root, ['update-index', '--cacheinfo', '100644,' + blob + ',' + file], { env });
    const tree = git(root, ['write-tree'], { env }).trim();
    const commit = git(root, ['commit-tree', tree, '-p', base], {
      input: 'Review standalone ' + view + ' view\n\nModel-Fingerprint: ' + expected + '\n',
    }).trim();
    const branch = 'model/' + view + '-' + expected.slice(0, 16);
    // Empty old value is an atomic create. Even a repeated run cannot move a branch.
    git(root, ['update-ref', '--no-deref', 'refs/heads/' + branch, commit, '']);
    return { branch, commit };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
