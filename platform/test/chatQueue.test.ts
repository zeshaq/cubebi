import { describe, expect, it } from 'vitest';
import { ChatQueue } from '../src/chatQueue.js';

function gate<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const never = () => new AbortController().signal;

describe('ChatQueue', () => {
  it('runs work for one thread FIFO and returns each result', async () => {
    const queue = new ChatQueue();
    const started: number[] = [];
    const gates = [gate<number>(), gate<number>(), gate<number>()];
    const runs = gates.map((g, i) =>
      queue.run('thread', never(), async () => {
        started.push(i + 1);
        return g.promise;
      }),
    );
    await tick();
    expect(started).toEqual([1]);
    gates[0]!.resolve(10);
    await tick();
    expect(started).toEqual([1, 2]);
    gates[1]!.resolve(20);
    await tick();
    expect(started).toEqual([1, 2, 3]);
    gates[2]!.resolve(30);
    await expect(Promise.all(runs)).resolves.toEqual([10, 20, 30]);
  });

  it('runs different threads in parallel', async () => {
    const queue = new ChatQueue();
    const started: string[] = [];
    const a = gate<string>();
    const b = gate<string>();
    const first = queue.run('a', never(), async () => {
      started.push('a');
      return a.promise;
    });
    const second = queue.run('b', never(), async () => {
      started.push('b');
      return b.promise;
    });
    await tick();
    expect(started).toEqual(['a', 'b']);
    b.resolve('B');
    a.resolve('A');
    await expect(first).resolves.toBe('A');
    await expect(second).resolves.toBe('B');
  });

  it('does not run already-aborted work', async () => {
    const queue = new ChatQueue();
    const controller = new AbortController();
    controller.abort();
    let ran = false;
    await expect(
      queue.run('thread', controller.signal, async () => {
        ran = true;
        return Promise.resolve(1);
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(ran).toBe(false);
  });

  it('rejects aborted queued work without running it and lets the next task run', async () => {
    const queue = new ChatQueue();
    const started: number[] = [];
    const first = gate<number>();
    const controller = new AbortController();
    const p1 = queue.run('thread', never(), async () => {
      started.push(1);
      return first.promise;
    });
    const p2 = queue.run('thread', controller.signal, async () => {
      started.push(2);
      return Promise.resolve(2);
    });
    const p3 = queue.run('thread', never(), async () => {
      started.push(3);
      return Promise.resolve(3);
    });
    await tick();
    expect(started).toEqual([1]);
    const aborted = expect(p2).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await aborted;
    first.resolve(1);
    await expect(p1).resolves.toBe(1);
    await expect(p3).resolves.toBe(3);
    expect(started).toEqual([1, 3]);
  });

  it('frees cancelled slots before the active run finishes', async () => {
    const queue = new ChatQueue(),
      first = gate<number>();
    const running = queue.run('a', never(), () => first.promise);
    for (let i = 0; i < 9; i++) {
      const abort = new AbortController();
      const pending = queue.run('a', abort.signal, () => Promise.resolve(1));
      abort.abort();
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    }
    first.resolve(0);
    await running;
  });

  it('lets the next task run after a rejection', async () => {
    const queue = new ChatQueue();
    const started: number[] = [];
    const first = gate<number>();
    const p1 = queue.run('thread', never(), async () => {
      started.push(1);
      return first.promise;
    });
    const p2 = queue.run('thread', never(), async () => {
      started.push(2);
      return Promise.resolve(2);
    });
    await tick();
    const failed = expect(p1).rejects.toThrow('boom');
    first.reject(new Error('boom'));
    await failed;
    await expect(p2).resolves.toBe(2);
    expect(started).toEqual([1, 2]);
  });
});
