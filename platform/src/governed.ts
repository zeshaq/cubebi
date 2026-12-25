import { randomUUID } from 'node:crypto';
import { boundedJson } from './boundedJson.js';
import { validGovernedQuery } from './governedQuery.js';
import { GovernedQueue } from './governedQueue.js';

export interface GovernedSettings {
  origin: string;
  audience: string;
  scope: string;
  perPerson: number;
}

type Access = () => Promise<string>;

interface Result {
  status: number;
  body: unknown;
  retryAfter?: string | null;
}

function refused(status: number): Result {
  return { status, body: { error: 'Request refused' } };
}

function discard(response: Response): void {
  void response.body?.cancel().catch(() => undefined);
}

// An injected transport or response stream may ignore the fetch signal.
async function untilAborted<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let reject!: (reason: unknown) => void;
  const stopped = new Promise<never>((_, fail) => {
    reject = fail;
  });
  const abort = () => reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    return await Promise.race([stopped, work()]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

export class GovernedClient {
  private readonly base: string;
  private readonly queue: GovernedQueue;

  private readonly exchange: (access: string, signal: AbortSignal) => Promise<string>;
  private readonly send: (url: string, init: RequestInit & { cache: 'no-store' }) => Promise<Response>;
  constructor(
    settings: GovernedSettings,
    exchange: (access: string, signal: AbortSignal) => Promise<string>,
    send: (url: string, init: RequestInit & { cache: 'no-store' }) => Promise<Response> = fetch,
  ) {
    this.send = send;
    this.exchange = exchange;
    const url = new URL(settings.origin);
    if (url.protocol !== 'https:' || settings.origin !== url.origin) {
      throw new Error('Invalid governed origin');
    }
    this.base = url.origin + '/cubejs-api/v1/';
    this.queue = new GovernedQueue(settings.perPerson);
  }

  async read(
    person: string,
    access: Access,
    query: unknown,
    signal: AbortSignal,
  ): Promise<{ status: number; body: unknown }> {
    signal.throwIfAborted();
    let payload: string | undefined;
    if (query !== null) {
      try {
        if (!validGovernedQuery(query)) return refused(400);
        payload = JSON.stringify({ query });
      } catch {
        return refused(400);
      }
    }
    try {
      const { status, body } = await this.queue.run(
        person,
        signal,
        () => this.attempt(access, payload, signal),
        (result) => result.retryAfter,
      );
      signal.throwIfAborted();
      return { status, body };
    } catch {
      signal.throwIfAborted();
      return refused(502);
    }
  }

  private async attempt(access: Access, payload: string | undefined, caller: AbortSignal): Promise<Result> {
    const signal = AbortSignal.any([caller, AbortSignal.timeout(30_000)]);
    let dispatched: string | undefined;
    try {
      return await untilAborted(signal, async () => {
        const token = await this.exchange(await access(), signal);
        signal.throwIfAborted();
        const init: RequestInit & { cache: 'no-store' } = {
          signal,
          redirect: 'error',
          cache: 'no-store',
          method: 'GET',
        };
        const headers: Record<string, string> = { authorization: 'Bearer ' + token };
        init.headers = headers;
        if (payload !== undefined) {
          init.method = 'POST';
          init.body = payload;
          headers['content-type'] = 'application/json';
          dispatched = randomUUID();
          headers['x-request-id'] = dispatched;
        }
        const response = await this.send(this.base + (payload === undefined ? 'meta' : 'load'), init);
        if (signal.aborted || response.status !== 200 || response.redirected) {
          discard(response);
          signal.throwIfAborted();
          const { status } = response;
          const result = refused(status >= 400 && status <= 599 ? status : 502);
          if (status === 429 || status === 503) result.retryAfter = response.headers.get('retry-after');
          return result;
        }
        if (
          !response.body ||
          response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json'
        ) {
          discard(response);
          return refused(502);
        }
        // boundedJson owns the reader lock. Abort the pipe to cancel its source too.
        const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>(), { signal });
        const body = await boundedJson(new Response(stream), 8 * 1024 * 1024);
        signal.throwIfAborted();
        if (
          !body ||
          typeof body !== 'object' ||
          'error' in body ||
          !(payload === undefined
            ? 'cubes' in body && Array.isArray(body.cubes)
            : 'data' in body && Array.isArray(body.data))
        )
          return refused(502);
        if (payload === undefined && 'cubes' in body) return { status: 200, body: { cubes: body.cubes } };
        if (
          !('query' in body) ||
          !validGovernedQuery(body.query) ||
          !('data' in body) ||
          !('annotation' in body) ||
          !body.annotation ||
          typeof body.annotation !== 'object'
        )
          return refused(502);
        return { status: 200, body: { query: body.query, data: body.data, annotation: body.annotation } };
      });
    } catch {
      if (signal.aborted && dispatched) void this.cancel(access, dispatched);
      caller.throwIfAborted();
      return refused(signal.aborted ? 504 : 502);
    }
  }

  private async cancel(access: Access, id: string): Promise<void> {
    const signal = AbortSignal.timeout(5_000);
    try {
      await untilAborted(signal, async () => {
        const token = await this.exchange(await access(), signal);
        signal.throwIfAborted();
        discard(
          await this.send(this.base + 'running-query/' + id, {
            method: 'DELETE',
            signal,
            redirect: 'error',
            cache: 'no-store',
            headers: { authorization: 'Bearer ' + token },
          }),
        );
      });
    } catch {
      // Cancellation is best effort and must preserve the original abort or timeout.
    }
  }
}
