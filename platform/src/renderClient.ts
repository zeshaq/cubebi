import http from 'node:http';
import { HttpError } from './errors.js';

const MAX_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 65_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PDF_SIGNATURE = Buffer.from('%PDF-');

type RenderJob = {
  id: number;
  ticket: string;
  search?: string;
} & (
  | { kind: 'report' | 'dashboard'; format: 'png' | 'pdf'; tile?: number; caller?: never }
  | { kind: 'dashboard'; format: 'png' | 'pdf'; caller: 'worker'; tile?: never }
  | { kind: 'dashboard'; format: 'csv'; tiles: number[]; caller: 'worker'; tile?: never }
);

export async function requestRender(socketPath: string, job: RenderJob): Promise<Buffer> {
  const body = JSON.stringify(job);
  return new Promise<Buffer>((resolve, reject) => {
    let settled = false;

    const fail = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req?.destroy();
      reject(new HttpError(503, 'Renderer unavailable'));
    };
    const timer = setTimeout(fail, TIMEOUT_MS);
    const req = http.request(
      {
        socketPath,
        path: '/render',
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.destroy();
          fail();
          return;
        }
        const expectedType = { png: 'image/png', pdf: 'application/pdf', csv: 'application/json' }[job.format];
        if ((res.headers['content-type'] ?? '').split(';', 1)[0]?.trim().toLowerCase() !== expectedType) {
          res.destroy();
          fail();
          return;
        }
        const declared = Number(res.headers['content-length']);
        if (Number.isFinite(declared) && declared > MAX_BYTES) {
          res.destroy();
          fail();
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_BYTES) {
            res.destroy();
            fail();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (settled) return;
          const data = Buffer.concat(chunks, total);
          // A scheduled CSV response is a set of files. The worker checks
          // every entry against the approved IDs before auditing the download.
          const signature =
            job.format === 'png' ? PNG_SIGNATURE : job.format === 'pdf' ? PDF_SIGNATURE : Buffer.from('[');
          if (!data.subarray(0, signature.length).equals(signature)) {
            fail();
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolve(data);
        });
        res.on('error', fail);
      },
    );
    req.on('error', fail);
    req.end(body);
  });
}
