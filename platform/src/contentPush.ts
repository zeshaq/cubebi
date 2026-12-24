import { createHash, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

const hash = (input: string | Buffer) => createHash('sha256').update(input).digest('hex');

function target(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
  if (value !== url.origin && value !== url.origin + '/') return null;
  return url.origin;
}

async function readCode() {
  const output = new Writable({
    write(_chunk, _encoding, cb) {
      cb();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: !!process.stdin.isTTY });
  try {
    const closed = new Promise<string>((resolve) => {
      rl.once('close', () => resolve(''));
      rl.once('SIGINT', () => resolve(''));
    });
    const answer = rl.question('', { signal: AbortSignal.timeout(300000) });
    return (await Promise.race([answer, closed])).trim();
  } finally {
    rl.close();
    process.stderr.write('\n');
  }
}

export async function push(bytes: Buffer, address: string): Promise<number> {
  const origin = target(address);
  if (!origin) {
    process.stderr.write('Use an HTTPS origin or loopback HTTP address without credentials or a path.\n');
    return 2;
  }
  const verifier = randomBytes(32).toString('hex'),
    digest = hash(bytes);
  const challenge = hash(verifier + ':' + digest);
  process.stderr.write(
    `Sign in to ${origin} and open\n${origin}/#/apply/${challenge}\nCompare ${challenge.slice(0, 12)} before approving one private import.\nEnter the one-use code (hidden): `,
  );
  let code: string;
  try {
    code = await readCode();
  } catch {
    return 2;
  }
  if (!/^[a-f0-9]{32}$/.test(code)) {
    process.stderr.write('Invalid approval code.\n');
    return 2;
  }
  try {
    const result = await fetch(origin + '/api/content/apply?mode=copy', {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(30000),
      headers: { 'content-type': 'application/json', authorization: 'Content ' + code + '.' + verifier + '.' + digest },
      body: new Uint8Array(bytes),
    });
    if (result.status !== 201) {
      process.stderr.write(`Import failed (HTTP ${result.status}). Check your permissions and approval.\n`);
      return 1;
    }
    const { id } = (await result.json()) as { id?: unknown };
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) throw new Error('Missing draft');
    process.stdout.write(`Created private draft ${origin}/#/dashboards/${id}\n`);
    return 0;
  } catch {
    process.stderr.write('Could not confirm import. Check your drafts before trying again.\n');
    return 1;
  }
}
