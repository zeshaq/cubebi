import { getEventListeners } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GovernedQueue } from '../src/governedQueue.js';

const done = () => undefined;
const signal = () => new AbortController().signal;

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('GovernedQueue', () => {
  it('shares slots across metadata and loads in FIFO order while other people proceed', async () => {
    const queue = new GovernedQueue(2);
    const first = gate();
    const second = gate();
    const third = gate();
    const starts: string[] = [];
    const submit = (name: string, wait: Promise<void>, person = 'alice') =>
      queue.run(
        person,
        signal(),
        () => {
          starts.push(name);
          return wait;
        },
        done,
      );

    const a = submit('load', first.promise);
    const b = submit('meta', second.promise);
    const c = submit('load2', third.promise);
    const d = submit('meta2', Promise.resolve());
    await submit('other', Promise.resolve(), 'bob');
    expect(starts).toEqual(['load', 'meta', 'other']);
    second.release();
    await b;
    expect(starts).toEqual(['load', 'meta', 'other', 'load2']);
    first.release();
    await Promise.all([a, d]);
    expect(starts).toEqual(['load', 'meta', 'other', 'load2', 'meta2']);
    third.release();
    await c;
    expect(queue['lanes'].size).toBe(0);
  });

  it('removes cancelled waiters immediately and skips already aborted calls', async () => {
    const queue = new GovernedQueue(1);
    const hold = gate();
    const running = queue.run('a', signal(), () => hold.promise, done);
    const controller = new AbortController();
    const attempt = vi.fn(() => Promise.resolve(1));
    const waiting = queue.run('a', controller.signal, attempt, done);
    const next = signal();
    const remaining = queue.run('a', next, () => Promise.resolve(2), done);
    controller.abort();
    await expect(waiting).rejects.toBe(controller.signal.reason);
    await expect(queue.run('b', controller.signal, attempt, done)).rejects.toBe(controller.signal.reason);
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
    hold.release();
    await running;
    await expect(remaining).resolves.toBe(2);
    expect(getEventListeners(next, 'abort')).toHaveLength(0);
    expect(attempt).not.toHaveBeenCalled();
    expect(queue['lanes'].size).toBe(0);
    expect(queue['outstanding']).toBe(0);
  });

  it('bounds waiters per person and reuses the space on cancellation', async () => {
    const queue = new GovernedQueue(1);
    const hold = gate();
    const running = queue.run('a', signal(), () => hold.promise, done);
    const controller = new AbortController();
    const submit = (s: AbortSignal) => queue.run('a', s, () => Promise.resolve(1), done);
    const cancelled = submit(controller.signal);
    const waiting = Array.from({ length: 63 }, () => submit(signal()));
    await expect(submit(signal())).rejects.toThrow('queue full');
    controller.abort();
    await expect(cancelled).rejects.toBe(controller.signal.reason);
    waiting.push(submit(signal()));
    hold.release();
    await Promise.all([running, ...waiting]);
    expect(queue['outstanding']).toBe(0);
  });

  it('bounds total work across people and drops idle keys', async () => {
    const queue = new GovernedQueue(1);
    const hold = gate();
    const submit = (person: string) => queue.run(person, signal(), () => hold.promise, done);
    const pending = Array.from({ length: 1024 }, (_, i) => submit(String(i)));
    await expect(submit('overflow')).rejects.toThrow('queue full');
    hold.release();
    await Promise.all(pending);
    await submit('overflow');
    expect(queue['lanes'].size).toBe(0);
    expect(queue['outstanding']).toBe(0);
  });

  it('backs off twice, keeps the slot and returns the final response', async () => {
    vi.useFakeTimers();
    const queue = new GovernedQueue(1);
    const shared = signal();
    let count = 0;
    const result = queue.run(
      'a',
      shared,
      () => Promise.resolve(++count),
      () => null,
    );
    const next = vi.fn(() => Promise.resolve(4));
    const waiting = queue.run('a', shared, next, done);
    await vi.advanceTimersByTimeAsync(99);
    expect(count).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(count).toBe(2);
    expect(next).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe(3);
    await expect(waiting).resolves.toBe(4);
    expect(getEventListeners(shared, 'abort')).toHaveLength(0);
  });

  it('cancels backoff and releases the slot without another attempt', async () => {
    vi.useFakeTimers();
    const queue = new GovernedQueue(1);
    const controller = new AbortController();
    const attempt = vi.fn(() => Promise.resolve(429));
    const result = queue.run('a', controller.signal, attempt, () => '10');
    const waiting = queue.run('a', signal(), () => Promise.resolve(200), done);
    await vi.advanceTimersByTimeAsync(1);
    expect(vi.getTimerCount()).toBe(1);
    controller.abort();
    await expect(result).rejects.toBe(controller.signal.reason);
    await expect(waiting).resolves.toBe(200);
    expect(vi.getTimerCount()).toBe(0);
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(queue['lanes'].size).toBe(0);
  });

  it.each([
    ['10', 10_000],
    ['Wed, 01 Jan 2025 00:00:02 GMT', 2000],
    ['Wednesday, 01-Jan-25 00:00:02 GMT', 2000],
    ['Wed Jan  1 00:00:02 2025', 2000],
    ['Tue, 31 Dec 2024 23:59:59 GMT', 0],
    ['0', 0],
  ] as const)('honors Retry-After %s', async (header, delay) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    const queue = new GovernedQueue(1);
    let count = 0;
    const result = queue.run(
      'a',
      signal(),
      () => Promise.resolve(++count),
      (n) => (n === 1 ? header : undefined),
    );
    const start = Date.now();
    await vi.advanceTimersByTimeAsync(Math.max(0, delay - 1));
    if (delay > 0) expect(count).toBe(1);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toBe(2);
    expect(Date.now() - start).toBe(delay);
  });

  it.each(['', '-1', '1.5', '1e1', 'invalid', '11', 'Wed, 01 Jan 2025 00:00:11 GMT'])(
    'returns the last value for invalid or excessive Retry-After "%s"',
    async (header) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
      const queue = new GovernedQueue(1);
      const attempt = vi.fn(() => Promise.resolve(429));
      const result = queue.run('a', signal(), attempt, () => header);
      await vi.runAllTimersAsync();
      await expect(result).resolves.toBe(429);
      expect(attempt).toHaveBeenCalledTimes(1);
    },
  );

  it('propagates exceptions without retry and starts the next waiter', async () => {
    const queue = new GovernedQueue(1);
    const error = new Error('failed');
    const attempt = vi.fn(() => Promise.reject(error));
    const failed = queue.run('a', signal(), attempt, () => null);
    const next = queue.run('a', signal(), () => Promise.resolve(200), done);
    await expect(failed).rejects.toBe(error);
    await expect(next).resolves.toBe(200);
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(queue['lanes'].size).toBe(0);
  });
});
