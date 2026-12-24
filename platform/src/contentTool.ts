// Check and format stay offline. Only an explicit apply --copy loads the connected client.
import { readSync, closeSync, openSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseContent, type ContentFile } from './contentFile.js';
import { canonicalContent } from './contentString.js';

/** F2 step 1: the only size limit of the format. Stop after one extra byte, even on stdin. */
export const MAX_CONTENT_BYTES = 1_000_000;

type Loaded = { ok: true; bytes: Uint8Array } | { ok: false; code: 1 | 2; message: string };
type Checked = { ok: true } | { ok: false; code: 1 | 2; message: string };

const safe = (text: string): string => text.replace(/\p{Cc}/gu, '?');

function loadBytes(path: string): Loaded {
  try {
    const fd = path === '-' ? 0 : openSync(path, 'r');
    try {
      const bytes = Buffer.alloc(MAX_CONTENT_BYTES + 1);
      let size = 0;
      while (size < bytes.length) {
        const n = readSync(fd, bytes, size, bytes.length - size, null);
        if (!n) return { ok: true, bytes: bytes.subarray(0, size) };
        size += n;
      }
      return { ok: false, code: 1, message: `file is over ${MAX_CONTENT_BYTES} bytes` };
    } finally {
      if (path !== '-') closeSync(fd);
    }
  } catch {
    return { ok: false, code: 2, message: 'cannot read file' };
  }
}

function checkBytes(bytes: Uint8Array): Checked {
  try {
    parseContent(bytes);
    return { ok: true };
  } catch (e) {
    return { ok: false, code: 1, message: e instanceof Error ? safe(e.message).slice(0, 200) : 'invalid content file' };
  }
}

const USAGE = 'Usage: contentTool check <file|->... | format <file|->\n';

export function main(
  argv: readonly string[],
  writeOut: (text: string) => void = (text) => {
    process.stdout.write(text);
  },
  writeErr: (text: string) => void = (text) => {
    process.stderr.write(text);
  },
): number {
  const [command, ...paths] = argv;
  if (command === 'apply') {
    writeErr('Use apply --copy <file> <origin> or Import in the app.\n');
    return 2;
  }
  if (command === 'check' && paths.length > 0) {
    let code = 0;
    for (const path of paths) {
      const loaded = loadBytes(path);
      const result = loaded.ok ? checkBytes(loaded.bytes) : loaded;
      if (result.ok) writeOut(`ok ${safe(path)}\n`);
      else {
        writeErr(`fail ${safe(path)}: ${result.message}\n`);
        code = result.code === 2 ? 2 : code || 1;
      }
    }
    return code;
  }
  if (command === 'format' && paths.length === 1) {
    const loaded = loadBytes(paths[0]!);
    if (!loaded.ok) {
      writeErr(`fail ${safe(paths[0]!)}: ${loaded.message}\n`);
      return loaded.code;
    }
    let file: ContentFile;
    try {
      file = parseContent(loaded.bytes);
    } catch (e) {
      const message = e instanceof Error ? safe(e.message).slice(0, 200) : 'invalid content file';
      writeErr(`fail ${safe(paths[0]!)}: ${message}\n`);
      return 1;
    }
    try {
      const text = canonicalContent(file);
      if (Buffer.byteLength(text) > MAX_CONTENT_BYTES) {
        writeErr('Formatted file exceeds size limit.\n');
        return 1;
      }
      writeOut(text);
    } catch {
      writeErr(`fail ${safe(paths[0]!)}: invalid content file\n`);
      return 1;
    }
    return 0;
  }
  writeErr(USAGE);
  return 2;
}

export async function run(argv: readonly string[]): Promise<number> {
  const [command, mode, path, origin] = argv;
  if (command !== 'apply' || mode !== '--copy' || !path || path === '-' || !origin || argv.length !== 4)
    return main(argv);
  const input = loadBytes(path);
  const result = input.ok ? checkBytes(input.bytes) : input;
  if (!result.ok) {
    process.stderr.write('Cannot apply file: ' + result.message + '\n');
    return result.code;
  }
  if (!input.ok) return input.code;
  const { push } = await import('./contentPush.js');
  return push(Buffer.from(input.bytes), origin);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = await run(process.argv.slice(2));
}
