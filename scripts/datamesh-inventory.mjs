// Generate the owner's download review list from one commit. No registry access,
// checkout, dependency installation, environment file or running stack needed.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], {
  cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
}).trimEnd();

function pinned(source) {
  if (!/^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$/.test(source)) throw Error();
  return source;
}

export function inventory(commit) {
  if (!/^[a-f0-9]{40}$/.test(commit) || git('cat-file', '-t', commit) !== 'commit') throw Error();
  const read = path => git('show', commit + ':' + path);
  const builds = [];
  for (const [part, locks] of [['platform', ['platform']], ['proxy', ['web']], ['renderer', ['web', 'renderer']]]) {
    const dockerfile = part + '/Dockerfile';
    const recipe = read(dockerfile);
    const images = [...recipe.matchAll(/^FROM\s+(\S+)/gmi)].map(([, image]) => pinned(image));
    if (!images.length) throw Error();
    builds.push({ part, dockerfile, images: [...new Set(images)], locks });
  }
  const database = pinned(read('docker-compose.yml').match(/^  db:\n    image:\s*(\S+)/m)?.[1]);
  const locks = {};
  for (const name of new Set(builds.flatMap(b => b.locks))) {
    const file = name + '/package-lock.json';
    const bytes = execFileSync('git', ['--no-replace-objects', 'show', commit + ':' + file], { cwd: root });
    const { lockfileVersion, packages } = JSON.parse(bytes);
    if (lockfileVersion !== 3 || !packages['']) throw Error();
    const downloads = [];
    for (const [path, item] of Object.entries(packages)) {
      if (path === '') continue;
      const { resolved, integrity, version, license, hasInstallScript } = item;
      if (!/^https:\/\/registry\.npmjs\.org\/[A-Za-z0-9@_./+-]+\.tgz$/.test(resolved)
        || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity) || !version) throw Error();
      downloads.push({ path, version, resolved, integrity, license: license ?? null, installScript: !!hasInstallScript });
    }
    if (!downloads.length) throw Error();
    locks[name] = { file, sha256: createHash('sha256').update(bytes).digest('hex'), downloads };
  }
  return { commit, database, builds, locks };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw Error();
    console.log(JSON.stringify(inventory(process.argv[2]), null, 2));
  } catch {
    console.error('Cannot inventory release. Give one full local commit ID and check the image pins and npm lock files.');
    process.exitCode = 1;
  }
}
