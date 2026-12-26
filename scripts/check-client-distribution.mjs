import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Keep the upstream research snapshot private. CubeBI's own writing and the
// attribution in generated notices are intentionally outside this text check.
export function upstreamAsset(path) {
  return /(?:^|\/)cloud-vs-core\/source(?:\/|$)/i.test(path) ||
    /(?:^|\/)(?:cube(?:js|[-_. ]?(?:dev|cloud))?[-_. ]?(?:brand|docs|favicon|logo|mark|wordmark)|(?:logo|favicon)[-_. ]?cube(?:js)?|cube(?:js|[-_. ]?cloud)?\.(?:svg|ico|png|webp|jpe?g)$)/i.test(path);
}

export function upstreamText(text) {
  return /\bCube Cloud\b|\bcube(?:js)?\.(?:dev|com|io)\/(?:docs|brand|logo)\b|\bdocs\.cube\.dev\b|\bPowered by Cube(?:\.js)?\b/i.test(text);
}

export function checkClient(dir, tracked) {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile()).map((file) => join(file.parentPath, file.name));
  const errors = tracked.filter(upstreamAsset);
  for (const file of files) {
    if (upstreamAsset(relative(dir, file)) || (/\.(?:js|css|html|svg|md|json|txt)$/i.test(file) &&
        file !== join(dir, 'third-party-licenses.txt') && upstreamText(readFileSync(file, 'utf8')))) {
      errors.push(file);
    }
  }
  const notices = readFileSync(join(dir, 'third-party-licenses.txt'), 'utf8');
  if (!notices.includes('@cubejs-client/core') || !notices.includes('Copyright')) errors.push('incomplete browser notices');
  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0');
  const errors = checkClient(join(root, 'web/client/dist'), tracked);
  for (const file of errors) console.error('Check distribution:', file);
  if (errors.length) process.exitCode = 1;
}
