const maxWaitingPerPerson = 64;
const maxOutstanding = 1024;
const maxDelayMs = 10_000;

interface Waiting {
  start: () => void;
}

interface Lane {
  active: number;
  waiting: Set<Waiting>;
}

const rfc850 = /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d\d)-(\w{3})-(\d\d) ([\d:]{8}) GMT$/;
const asctime = /^(\w{3}) (\w{3}) ( [1-9]|[12]\d|3[01]) (\d\d:\d\d:\d\d) (\d{4})$/;

// Normalize the two legacy HTTP-date formats before checking the UTC round trip.
function httpDate(value: string): number {
  const legacy = rfc850.exec(value);
  const short = asctime.exec(value);
  if (legacy) {
    const cutoff = new Date().getUTCFullYear() + 50;
    const year = cutoff - ((cutoff - Number(legacy[4])) % 100);
    value = `${value.slice(0, 3)}, ${legacy[2]} ${legacy[3]} ${year} ${legacy[5]} GMT`;
  } else if (short) {
    const day = String(short[3]).replace(' ', '0');
    value = `${short[1]}, ${day} ${short[2]} ${short[5]} ${short[4]} GMT`;
  }
  const date = new Date(value);
  return date.toUTCString() === value ? date.getTime() : NaN;
}

function retryDelay(header: string | null, retries: number): number | undefined {
  if (header === null) return 100 * 2 ** retries;
  const value = header.trim();
  if (/^\d+$/.test(value)) {
    const delay = Number(value) * 1000;
    return delay <= maxDelayMs ? delay : undefined;
  }
  const delay = Math.max(0, httpDate(value) - Date.now());
  return delay <= maxDelayMs ? delay : undefined;
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'));
    }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

async function withRetries<T>(
  signal: AbortSignal,
  attempt: () => Promise<T>,
  retryAfter: (value: T) => string | null | undefined,
): Promise<T> {
  for (let retries = 0; ; retries++) {
    signal.throwIfAborted();
    const value = await attempt();
    signal.throwIfAborted();
    if (retries === 2) return value;
    const header = retryAfter(value);
    if (header === undefined) return value;
    const delay = retryDelay(header, retries);
    if (delay === undefined) return value;
    await pause(delay, signal);
  }
}

export class GovernedQueue {
  private readonly lanes = new Map<string, Lane>();
  private outstanding = 0;

  private readonly perPerson: number;

  constructor(perPerson: number) {
    if (!Number.isSafeInteger(perPerson) || perPerson < 1) {
      throw new RangeError('Invalid per-person concurrency');
    }
    this.perPerson = perPerson;
  }

  async run<T>(
    person: string,
    signal: AbortSignal,
    attempt: () => Promise<T>,
    retryAfter: (value: T) => string | null | undefined,
  ): Promise<T> {
    signal.throwIfAborted();
    const lane = this.lanes.get(person) ?? { active: 0, waiting: new Set<Waiting>() };
    if (this.outstanding >= maxOutstanding || lane.waiting.size >= maxWaitingPerPerson) {
      throw new Error('Governed queue full');
    }
    this.lanes.set(person, lane);
    this.outstanding++;
    if (lane.active < this.perPerson) {
      lane.active++;
    } else {
      await new Promise<void>((resolve, reject) => {
        const entry = {
          start() {
            signal.removeEventListener('abort', cancel);
            resolve();
          },
        };
        const cancel = () => {
          lane.waiting.delete(entry);
          this.outstanding--;
          reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'));
        };
        lane.waiting.add(entry);
        signal.addEventListener('abort', cancel, { once: true });
      });
    }

    // Keep the slot through backoff. Hand it directly to the oldest waiter so
    // a new arrival cannot take it before the waiting promise resumes.
    try {
      return await withRetries(signal, attempt, retryAfter);
    } finally {
      this.outstanding--;
      const next = lane.waiting.values().next();
      if (next.done) {
        lane.active--;
        if (lane.active === 0) this.lanes.delete(person);
      } else {
        lane.waiting.delete(next.value);
        next.value.start();
      }
    }
  }
}
