// Pure job policy: when a failed attempt is retried, and how a running job is bounded in time.

/** Thrown by runWithTimeout when the task has not settled within the given time. */
export class JobTimeout extends Error {
  readonly timeoutMs: number;
  constructor(timeoutMs: number) {
    super(`Job timed out after ${timeoutMs}ms`);
    this.name = 'JobTimeout';
    this.timeoutMs = timeoutMs;
  }
}

/** A personal delivery lost its saved access or its published dashboard changed. */
export class StopDelivery extends Error {}

/** Delay in milliseconds before the next attempt, after the given number of attempts have failed; null when no retry remains. */
export function retryDelay(attempts: number): number | null {
  if (attempts === 1) return 60_000;
  if (attempts === 2) return 300_000;
  return null;
}

/**
 * Runs task with a signal that is aborted when ms elapses, rejecting with JobTimeout at that point.
 * The task's own result or error is returned unchanged when it settles first. The timer is always
 * cleared, and a task settling after the timeout neither changes the outcome nor surfaces unhandled.
 */
export async function runWithTimeout<T>(task: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new JobTimeout(ms));
      }, ms);
      try {
        Promise.resolve(task(controller.signal)).then(resolve, reject);
      } catch (e: unknown) {
        reject(e instanceof Error ? e : new Error('Job failed'));
      }
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
