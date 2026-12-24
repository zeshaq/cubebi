import { createHash, randomBytes } from 'node:crypto';
import { HttpError } from './errors.js';

const CAPACITY = 10000;
const TTL_MS = 60000;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export class ContentProofs {
  readonly #pending = new Map<string, { challenge: string; expires: number; session: string }>();
  readonly #clock: () => number;
  constructor(clock: () => number) {
    this.#clock = clock;
  }
  issue(session: string, challenge: string): string {
    const now = this.#clock();
    for (const [key, grant] of this.#pending) {
      if (grant.expires <= now) this.#pending.delete(key);
    }
    if (this.#pending.size >= CAPACITY) throw new HttpError(429, 'Too many pending imports');
    const code = randomBytes(16).toString('hex');
    this.#pending.set(hash(code), { challenge, expires: now + TTL_MS, session });
    return code;
  }
  redeem(code: string, verifier: string, digest: string): string | undefined {
    const key = hash(code);
    const grant = this.#pending.get(key);
    if (!grant) return;
    this.#pending.delete(key);
    if (grant.expires > this.#clock() && grant.challenge === hash(verifier + ':' + digest)) return grant.session;
  }
}
