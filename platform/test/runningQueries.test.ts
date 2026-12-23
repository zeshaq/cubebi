import { describe, expect, it } from 'vitest';
import { RunningQueries } from '../src/runningQueries.js';

const TEN_MINUTES = 10 * 60 * 1000;
const MAX_PER_SESSION = 200;
const MAX_PER_CALLER = 100;

function makeRegistry(start = 1_000_000) {
  let now = start;
  return {
    registry: new RunningQueries(() => now),
    advance: (ms: number): void => {
      now += ms;
    },
  };
}

describe('basic recording and cancellation', () => {
  it('returns minted ids in begin order once, then an empty list', () => {
    const { registry } = makeRegistry();
    registry.begin('session-1', 'caller-1', 'minted-z');
    registry.begin('session-1', 'caller-1', 'minted-a');
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-z', 'minted-a']);
    expect(registry.cancel('session-1', 'caller-1')).toEqual([]);
  });

  it('returns an empty list for an unknown session or caller', () => {
    const { registry } = makeRegistry();
    registry.begin('session-1', 'caller-1', 'minted-1');
    expect(registry.cancel('session-2', 'caller-1')).toEqual([]);
    expect(registry.cancel('session-1', 'caller-2')).toEqual([]);
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-1']);
  });

  it('still returns minted ids after the request has completed, once', () => {
    const { registry } = makeRegistry();
    const done = registry.begin('session-1', 'caller-1', 'minted-1');
    expect(done()).toEqual([]);
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-1']);
    expect(registry.cancel('session-1', 'caller-1')).toEqual([]);
  });

  it('works with the default clock', () => {
    const registry = new RunningQueries();
    registry.begin('session-1', 'caller-1', 'minted-1');
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-1']);
  });

  it('returns an empty list from the completion callback when cancellation was not requested', () => {
    const { registry } = makeRegistry();
    const first = registry.begin('session-1', 'caller-1', 'minted-1');
    const second = registry.begin('session-1', 'caller-1', 'minted-2');
    expect(first()).toEqual([]);
    expect(second()).toEqual([]);
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-1', 'minted-2']);
  });
});

describe('session and caller isolation', () => {
  it('keeps the same caller id separate in different sessions', () => {
    const { registry } = makeRegistry();
    registry.begin('session-1', 'caller-1', 'minted-1');
    registry.begin('session-2', 'caller-1', 'minted-2');
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-1']);
    expect(registry.cancel('session-2', 'caller-1')).toEqual(['minted-2']);
    expect(registry.cancel('session-1', 'caller-1')).toEqual([]);
  });

  it('keeps different caller ids separate in the same session', () => {
    const { registry } = makeRegistry();
    registry.begin('session-1', 'caller-1', 'minted-1');
    registry.begin('session-1', 'caller-2', 'minted-2');
    expect(registry.cancel('session-1', 'caller-2')).toEqual(['minted-2']);
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-1']);
  });

  it('keeps the same minted id separate for different callers', () => {
    const { registry } = makeRegistry();
    registry.begin('session-1', 'caller-1', 'minted-1');
    registry.begin('session-1', 'caller-2', 'minted-1');
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-1']);
    expect(registry.cancel('session-1', 'caller-2')).toEqual(['minted-1']);
  });

  it('does not share state between instances', () => {
    const first = new RunningQueries();
    const second = new RunningQueries();
    first.begin('session-1', 'caller-1', 'minted-1');
    expect(second.cancel('session-1', 'caller-1')).toEqual([]);
    expect(first.cancel('session-1', 'caller-1')).toEqual(['minted-1']);
  });

  it('cancels by session and caller alone, so a view-as request in the same session cancels its own ids', () => {
    const { registry } = makeRegistry();
    registry.begin('admin-session-hash', 'caller-1', 'minted-1');
    expect(registry.cancel('admin-session-hash', 'caller-1')).toEqual(['minted-1']);
  });
});

describe('repeat cancellation after the last open request ends', () => {
  it('returns the minted ids once more when the last open request ends after a cancel', () => {
    const { registry } = makeRegistry();
    const first = registry.begin('session-1', 'caller-1', 'minted-1');
    const second = registry.begin('session-1', 'caller-1', 'minted-2');
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-1', 'minted-2']);
    expect(registry.cancel('session-1', 'caller-1')).toEqual([]);
    expect(first()).toEqual([]);
    expect(second()).toEqual(['minted-1', 'minted-2']);
    expect(second()).toEqual([]);
    expect(registry.cancel('session-1', 'caller-1')).toEqual([]);
  });

  it('does not cancel a new query that reuses a caller id during the repeat', () => {
    const { registry } = makeRegistry();
    const first = registry.begin('session-1', 'caller-1', 'minted-1');
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-1']);
    expect(registry.cancel('session-1', 'caller-1')).toEqual([]);
    const second = registry.begin('session-1', 'caller-1', 'minted-2');
    expect(first()).toEqual(['minted-1']);
    expect(second()).toEqual([]);
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-2']);
  });

  it('does not arm a repeat for a request begun after a cancel with nothing open', () => {
    const { registry } = makeRegistry();
    const first = registry.begin('session-1', 'caller-1', 'minted-1');
    expect(first()).toEqual([]);
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-1']);
    const second = registry.begin('session-1', 'caller-1', 'minted-2');
    expect(second()).toEqual([]);
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-2']);
  });

  it('treats a second call to the completion callback as a no-op', () => {
    const { registry } = makeRegistry();
    const done = registry.begin('session-1', 'caller-1', 'minted-1');
    expect(done()).toEqual([]);
    expect(done()).toEqual([]);
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-1']);
  });
});

describe('the ten-minute window', () => {
  it('returns an id begun one millisecond before the window ends', () => {
    const { registry, advance } = makeRegistry();
    registry.begin('session-1', 'caller-1', 'minted-1');
    advance(TEN_MINUTES - 1);
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-1']);
  });

  it('excludes an id begun exactly ten minutes earlier', () => {
    const { registry, advance } = makeRegistry();
    registry.begin('session-1', 'caller-1', 'minted-1');
    advance(TEN_MINUTES);
    expect(registry.cancel('session-1', 'caller-1')).toEqual([]);
  });

  it('excludes an id begun more than ten minutes earlier', () => {
    const { registry, advance } = makeRegistry();
    registry.begin('session-1', 'caller-1', 'minted-1');
    advance(TEN_MINUTES + 1);
    expect(registry.cancel('session-1', 'caller-1')).toEqual([]);
  });

  it('returns only the unexpired ids when ages are mixed', () => {
    const { registry, advance } = makeRegistry();
    registry.begin('session-1', 'caller-1', 'minted-old');
    advance(9 * 60 * 1000);
    registry.begin('session-1', 'caller-1', 'minted-fresh');
    advance(2 * 60 * 1000);
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-fresh']);
  });

  it('does not repeat ids that have expired by the time the last open request ends', () => {
    const { registry, advance } = makeRegistry();
    const first = registry.begin('session-1', 'caller-1', 'minted-old');
    advance(9 * 60 * 1000);
    const second = registry.begin('session-1', 'caller-1', 'minted-fresh');
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-old', 'minted-fresh']);
    advance(2 * 60 * 1000);
    expect(first()).toEqual([]);
    expect(second()).toEqual(['minted-fresh']);
  });

  it('returns an empty list from the completion callback when every id has expired', () => {
    const { registry, advance } = makeRegistry();
    const done = registry.begin('session-1', 'caller-1', 'minted-1');
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-1']);
    advance(TEN_MINUTES + 1);
    expect(done()).toEqual([]);
  });
});

describe('bounds and eviction', () => {
  it('keeps all 100 minted ids for one caller', () => {
    const { registry } = makeRegistry();
    for (let i = 1; i <= MAX_PER_CALLER; i++) registry.begin('session-1', 'caller-1', `minted-${i}`);
    expect(registry.cancel('session-1', 'caller-1')).toEqual(
      Array.from({ length: MAX_PER_CALLER }, (_, j) => `minted-${j + 1}`),
    );
  });

  it('keeps only the most recent 100 minted ids for one caller', () => {
    const { registry } = makeRegistry();
    for (let i = 1; i <= MAX_PER_CALLER + 1; i++) registry.begin('session-1', 'caller-1', `minted-${i}`);
    expect(registry.cancel('session-1', 'caller-1')).toEqual(
      Array.from({ length: MAX_PER_CALLER }, (_, j) => `minted-${j + 2}`),
    );
  });

  it('repeats only the retained 100 minted ids when the last open request ends', () => {
    const { registry } = makeRegistry();
    const dones: Array<() => string[]> = [];
    for (let i = 1; i <= MAX_PER_CALLER; i++) dones.push(registry.begin('session-1', 'caller-1', `minted-${i}`));
    const last = registry.begin('session-1', 'caller-1', `minted-${MAX_PER_CALLER + 1}`);
    const retained = Array.from({ length: MAX_PER_CALLER }, (_, j) => `minted-${j + 2}`);
    expect(registry.cancel('session-1', 'caller-1')).toEqual(retained);
    for (const done of dones) expect(done()).toEqual([]);
    expect(last()).toEqual(retained);
    expect(registry.cancel('session-1', 'caller-1')).toEqual([]);
  });

  it('keeps 200 caller ids in one session, and a further minted id for an existing caller evicts nobody', () => {
    const { registry } = makeRegistry();
    for (let i = 0; i < MAX_PER_SESSION; i++) registry.begin('session-1', `caller-${i}`, `minted-${i}`);
    registry.begin('session-1', 'caller-0', 'minted-0-second');
    expect(registry.cancel('session-1', 'caller-0')).toEqual(['minted-0', 'minted-0-second']);
    expect(registry.cancel('session-1', `caller-${MAX_PER_SESSION - 1}`)).toEqual([`minted-${MAX_PER_SESSION - 1}`]);
  });

  it('evicts only the oldest caller id when a session gains a 201st caller id', () => {
    const { registry } = makeRegistry();
    for (let i = 0; i <= MAX_PER_SESSION; i++) registry.begin('session-1', `caller-${i}`, `minted-${i}`);
    expect(registry.cancel('session-1', 'caller-0')).toEqual([]);
    expect(registry.cancel('session-1', 'caller-1')).toEqual(['minted-1']);
    expect(registry.cancel('session-1', `caller-${MAX_PER_SESSION}`)).toEqual([`minted-${MAX_PER_SESSION}`]);
  });

  it('ignores the completion callback of an evicted entry when the caller id has been begun again', () => {
    const { registry } = makeRegistry();
    const staleDone = registry.begin('session-1', 'caller-0', 'minted-0');
    for (let i = 1; i <= MAX_PER_SESSION; i++) registry.begin('session-1', `caller-${i}`, `minted-${i}`);
    expect(registry.cancel('session-1', 'caller-0')).toEqual([]);
    const newDone = registry.begin('session-1', 'caller-0', 'minted-new');
    expect(registry.cancel('session-1', 'caller-0')).toEqual(['minted-new']);
    expect(staleDone()).toEqual([]);
    expect(newDone()).toEqual(['minted-new']);
    // Re-adding caller-0 evicted caller-1.
    expect(registry.cancel('session-1', 'caller-1')).toEqual([]);
    expect(registry.cancel('session-1', 'caller-2')).toEqual(['minted-2']);
  });

  it('keeps 10,000 caller ids in all', () => {
    const { registry } = makeRegistry();
    for (let s = 0; s < 100; s++) {
      for (let c = 0; c < 100; c++) registry.begin(`session-${s}`, `caller-${c}`, `minted-${s}-${c}`);
    }
    expect(registry.cancel('session-0', 'caller-0')).toEqual(['minted-0-0']);
    expect(registry.cancel('session-99', 'caller-99')).toEqual(['minted-99-99']);
  });

  it('evicts only the oldest caller id in all when a 10,001st is begun', () => {
    const { registry } = makeRegistry();
    for (let s = 0; s < 100; s++) {
      for (let c = 0; c < 100; c++) registry.begin(`session-${s}`, `caller-${c}`, `minted-${s}-${c}`);
    }
    registry.begin('session-100', 'caller-0', 'minted-new');
    expect(registry.cancel('session-0', 'caller-0')).toEqual([]);
    expect(registry.cancel('session-0', 'caller-1')).toEqual(['minted-0-1']);
    expect(registry.cancel('session-100', 'caller-0')).toEqual(['minted-new']);
  });
});
