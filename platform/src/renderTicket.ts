import { createHash, randomBytes } from 'node:crypto';

const TOKEN_BYTES = 32;
const TTL_MS = 2 * 60 * 1000;
const MAX_READS = 200;
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

interface Entry<T> {
  value: T;
  expiresAt: number;
  reads: number;
}

export class RenderTickets<T> {
  readonly #now: () => number;
  readonly #entries = new Map<string, Entry<T>>();

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  issue(value: T): string {
    const at = this.#now();
    this.#prune(at);
    const token = randomBytes(TOKEN_BYTES).toString('hex');
    this.#entries.set(this.#hash(token), { value, expiresAt: at + TTL_MS, reads: 0 });
    return token;
  }

  read(token: string): T | undefined {
    if (!this.#valid(token)) return undefined;
    this.#prune(this.#now());
    const entry = this.#entries.get(this.#hash(token));
    if (!entry || entry.reads >= MAX_READS) return undefined;
    entry.reads += 1;
    return entry.value;
  }

  revoke(token: string): void {
    if (!this.#valid(token)) return;
    this.#entries.delete(this.#hash(token));
  }

  #valid(token: unknown): token is string {
    return typeof token === 'string' && TOKEN_PATTERN.test(token);
  }

  #hash(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
  }

  #prune(at: number): void {
    for (const [key, entry] of this.#entries) {
      if (entry.expiresAt <= at || entry.reads >= MAX_READS) this.#entries.delete(key);
    }
  }
}
