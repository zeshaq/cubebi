import { notifyOperator } from './jobs/healthMail.js';

// Deliberately silent about account data and transport or directory failures.
try {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    const data = Buffer.from(chunk as Uint8Array);
    bytes += data.length;
    if (bytes > 4096) throw Error('Status input too long');
    chunks.push(data);
  }
  const input: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  await notifyOperator(input);
  process.stdout.write('accepted\n');
} catch {
  process.stderr.write('Status delivery could not be confirmed.\n');
  process.exitCode = 1;
}
