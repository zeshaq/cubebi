import { constants, openSync, fstatSync, readFileSync, closeSync } from 'node:fs';

// The checker and the offline example review accept the same kind of download.
export function readDraft(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < 1 || stat.size > 65536) throw Error();
    const bytes = readFileSync(fd);
    if (bytes.length !== stat.size) throw Error();
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } finally {
    closeSync(fd);
  }
}
