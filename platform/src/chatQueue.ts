import { HttpError } from './errors.js';

// The single platform process owns active streams. Queue without holding a
// database connection. An abandoned waiter never runs its callback.
export class ChatQueue {
  private readonly tails = new Map<string, Promise<void>>();
  private readonly depth = new Map<string, number>();
  async run<T>(key: string, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    const count = this.depth.get(key) ?? 0;
    if (count >= 8) throw new HttpError(429, 'Too many messages waiting');
    this.depth.set(key, count + 1);
    const before = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const lock = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = before.then(() => lock);
    this.tails.set(key, tail);
    let cancel!: () => void;
    const aborted = new Promise<never>((_, reject) => {
      cancel = () => reject(new DOMException('Cancelled', 'AbortError'));
      signal.addEventListener('abort', cancel, { once: true });
    });
    try {
      await Promise.race([before, aborted]);
      signal.throwIfAborted();
      return await work();
    } finally {
      signal.removeEventListener('abort', cancel);
      release();
      const left = this.depth.get(key)! - 1;
      if (left) this.depth.set(key, left);
      else this.depth.delete(key);
      void tail.then(() => {
        if (this.tails.get(key) === tail) this.tails.delete(key);
      });
    }
  }
}
