import { afterEach, describe, expect, it, vi } from 'vitest';
import { JobTimeout, retryDelay, runWithTimeout } from '../src/jobs/policy.js';

describe('retryDelay', () => {
  it('waits a minute after the first failed attempt', () => {
    expect(retryDelay(1)).toBe(60_000);
  });

  it('waits five minutes after the second failed attempt', () => {
    expect(retryDelay(2)).toBe(300_000);
  });

  it.each([0, 3, 4, 100, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('returns null for attempts %s', (attempts) => {
    expect(retryDelay(attempts)).toBeNull();
  });
});

describe('runWithTimeout', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the task result and leaves the signal unaborted', async () => {
    let seen: AbortSignal | undefined;
    const result = await runWithTimeout((signal) => {
      seen = signal;
      return Promise.resolve('done');
    }, 1_000);
    expect(result).toBe('done');
    expect(seen?.aborted).toBe(false);
  });

  it('propagates a task rejection unchanged', async () => {
    const failure = new Error('task failed');
    await expect(runWithTimeout(async () => Promise.reject(failure), 1_000)).rejects.toBe(failure);
  });

  it('propagates a synchronous task throw unchanged', async () => {
    const failure = new Error('thrown');
    await expect(
      runWithTimeout(() => {
        throw failure;
      }, 1_000),
    ).rejects.toBe(failure);
  });

  it('aborts the signal and rejects with JobTimeout when the task does not settle in time', async () => {
    vi.useFakeTimers();
    let seen: AbortSignal | undefined;
    let aborted = false;
    const promise = runWithTimeout((signal) => {
      seen = signal;
      signal.addEventListener('abort', () => {
        aborted = true;
      });
      return new Promise<never>(() => undefined);
    }, 100);
    const assertion = expect(promise).rejects.toBeInstanceOf(JobTimeout);
    await vi.advanceTimersByTimeAsync(100);
    await assertion;
    expect(seen?.aborted).toBe(true);
    expect(aborted).toBe(true);
  });

  it('rejects with a JobTimeout naming the limit', async () => {
    const promise = runWithTimeout(() => new Promise<never>(() => undefined), 5);
    const error = await promise.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JobTimeout);
    expect((error as Error).name).toBe('JobTimeout');
    expect((error as JobTimeout).timeoutMs).toBe(5);
    expect((error as Error).message).toContain('5');
  });

  it('does not let a late task resolution change the timeout outcome', async () => {
    let resolveTask: ((value: string) => void) | undefined;
    const promise = runWithTimeout(
      () =>
        new Promise<string>((resolve) => {
          resolveTask = resolve;
        }),
      5,
    );
    await expect(promise).rejects.toBeInstanceOf(JobTimeout);
    resolveTask?.('late');
    await expect(promise).rejects.toBeInstanceOf(JobTimeout);
  });

  it('swallows a late task rejection after the timeout', async () => {
    let rejectTask: ((reason: unknown) => void) | undefined;
    const promise = runWithTimeout(
      () =>
        new Promise<never>((_resolve, reject) => {
          rejectTask = reject;
        }),
      5,
    );
    await expect(promise).rejects.toBeInstanceOf(JobTimeout);
    rejectTask?.(new Error('late failure'));
    await new Promise((resolve) => setTimeout(resolve, 10));
  });

  it('clears the timer when the task succeeds', async () => {
    vi.useFakeTimers();
    const promise = runWithTimeout(() => Promise.resolve('ok'), 1_000);
    expect(vi.getTimerCount()).toBe(1);
    await expect(promise).resolves.toBe('ok');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears the timer when the task rejects', async () => {
    vi.useFakeTimers();
    const failure = new Error('task failed');
    const promise = runWithTimeout(() => Promise.reject(failure), 1_000);
    expect(vi.getTimerCount()).toBe(1);
    await expect(promise).rejects.toBe(failure);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears the timer when the task throws synchronously', async () => {
    vi.useFakeTimers();
    const failure = new Error('thrown');
    const promise = runWithTimeout(() => {
      throw failure;
    }, 1_000);
    expect(vi.getTimerCount()).toBe(1);
    await expect(promise).rejects.toBe(failure);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves no timer behind after a timeout', async () => {
    vi.useFakeTimers();
    const promise = runWithTimeout(() => new Promise<never>(() => undefined), 100);
    const assertion = expect(promise).rejects.toBeInstanceOf(JobTimeout);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(100);
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });
});
