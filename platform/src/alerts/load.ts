import { setTimeout as sleep } from 'node:timers/promises';
import { cubeTokenFor, mintRequestId } from '../cubeProxy.js';
import { roleHolds } from '../permissions.js';
import { HttpError } from '../errors.js';
import type { SessionRow } from '../sessionStore.js';
import { identityFor } from '../viewAs.js';
import { EARLIER_VALUES } from './target.js';

type Row = Record<string, unknown>;
function record(value: unknown): value is Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// One measure and at most 31 periods. Bound metadata too, before parsing.
async function readAnswer(response: Response): Promise<unknown> {
  if (!response.body) throw new Error('Empty Cube response');
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    const value: unknown = chunk.value;
    if (chunk.done) return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
    if (!(value instanceof Uint8Array)) throw new Error('Invalid response chunk');
    size += value.byteLength;
    if (size > 1024 * 1024) {
      await reader.cancel();
      throw new Error('Oversized Cube response');
    }
    parts.push(value);
  }
}

export function alertLoader(config: { cubeUrl: string; cubeApiSecret: string }) {
  return async (session: Pick<SessionRow, 'userSub' | 'claims' | 'viewAs'>, query: Row): Promise<Row[]> => {
    const { role } = identityFor(session);
    if (session.viewAs != null || !roleHolds(role, 'cube.query')) throw new HttpError(403, 'Cannot run this check');
    const signal = AbortSignal.timeout(15000);
    const body = JSON.stringify({ query });
    // No browser headers or credentials are forwarded. Polls share the
    // logical request ID so Cube can finish the same queued load.
    const requestId = mintRequestId(undefined);
    try {
      for (;;) {
        const response = await fetch(config.cubeUrl + '/cubejs-api/v1/load', {
          method: 'POST',
          redirect: 'error',
          signal,
          body,
          headers: {
            Authorization: cubeTokenFor(session, role, config.cubeApiSecret, Math.floor(Date.now() / 1000)),
            'Content-Type': 'application/json',
            'x-request-id': requestId,
          },
        });
        const result = await readAnswer(response);
        if (!response.ok || !record(result)) break;
        if (result.error === 'Continue wait') {
          await sleep(500, undefined, { signal });
          continue;
        }
        const rows: unknown = result.data;
        if (!('error' in result) && Array.isArray(rows) && rows.length <= EARLIER_VALUES + 1 && rows.every(record))
          return rows;
        break;
      }
    } catch {
      // Do not pass upstream bodies, query text or credentials into errors.
    }
    throw new HttpError(502, 'Could not check the saved report');
  };
}
