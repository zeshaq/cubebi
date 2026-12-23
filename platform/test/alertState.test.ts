// What a series of an alert's checks means, and what its owner is told (src/alerts/state.ts).
import { describe, expect, it } from 'vitest';
import { evaluate, type NoDataReason } from '../src/alerts/evaluate.js';
import {
  begin,
  identityHash,
  queryHash,
  requireSnooze,
  startsAgain,
  step,
  type AlertEvent,
  type AlertState,
  type Basis,
  type Check,
} from '../src/alerts/state.js';
import type { AlertRule } from '../src/alerts/target.js';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse('2026-09-01T07:00:00Z');
/** The day a check of a series begins: the first on day 0. */
const day = (n: number) => new Date(START + n * DAY);
const iso = (n: number) => day(n).toISOString();

type Says = 'holds' | 'holds-not' | 'error' | NoDataReason;
function checkAt(began: Date, says: Says): Check {
  if (says === 'holds' || says === 'holds-not' || says === 'error') return { began, answer: says };
  return { began, answer: 'no-data', reason: says };
}

/** Freezes a state, so that a step that changed the one it was given would throw. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null) Object.values(Object.freeze(value)).forEach(frozen);
  return value;
}

/** A check each day from day 0, each ending as it begins, with the events by day. */
function run(from: AlertState, series: Says[], snoozedUntil: (n: number) => Date | null = () => null) {
  let state = frozen(from);
  const events: [number, AlertEvent][] = [];
  series.forEach((says, n) => {
    const out = step(state, checkAt(day(n), says), day(n), snoozedUntil(n));
    state = frozen(out.state);
    if (out.event) events.push([n, out.event]);
  });
  return { state, events, kinds: events.map(([n, e]) => `${n} ${e.kind}`) };
}
const H = 'holds';
const N = 'holds-not';
const E = 'error';
const X = 'no-rows';
const F = 'too-few-values';

describe('the condition', () => {
  // Task 4.5.5: 90, 110, 120, 115, 80, 105 against "above 100".
  const rule: AlertRule = { kind: 'level', is: 'above', line: 100 };
  const says = (value: number | null): Says => {
    if (value === null) return E;
    const input = { target: { time: null }, measure: 'm', rule, localNow: '2026-09-15T07:00', earlier: [] };
    const verdict = evaluate({ ...input, rows: [{ m: String(value) }] });
    return verdict.answer === 'no-data' ? verdict.reason : verdict.answer;
  };
  const values = [90, 110, 120, 115, 80, 105];

  it('fires once on entry, stays quiet while true, and fires again after recovery', () => {
    const { events, state } = run(begin(null), values.map(says));
    expect(events).toEqual([
      [1, { kind: 'fired', tell: true, since: iso(1), number: 1 }],
      [4, { kind: 'resolved', tell: false, since: iso(1) }],
      [5, { kind: 'fired', tell: true, since: iso(5), number: 2 }],
    ]);
    expect(state.condition).toEqual({ is: 'firing', since: iso(5), known: true });
  });

  it.each([
    ['an error', [E], ['1 fired', '3 failed', '4 recovered', '5 resolved', '6 fired']],
    ['no data', [X], ['1 fired', '5 resolved', '6 fired']],
    ['four without data', [X, X, X, X], ['1 fired', '5 no-data', '7 recovered', '8 resolved', '9 fired']],
  ] as const)('gives the same two with %s in between', (_what, gap, kinds) => {
    const series = values.map(says);
    expect(run(begin(null), [...series.slice(0, 3), ...gap, ...series.slice(3)]).kinds).toEqual(kinds);
  });

  it.each([
    ['unknown, holds not: quiet, no event', [N], [], 'quiet'],
    ['quiet, holds not: stays', [N, N], [], 'quiet'],
    ['unknown, holds: fired', [H], ['0 fired'], 'firing'],
    ['quiet, no data, firing is one new firing', [N, X, H], ['2 fired'], 'firing'],
    ['firing, no data, quiet is one recovery', [H, X, N], ['0 fired', '2 resolved'], 'quiet'],
    ['a gap from the start leaves it unknown', [X, X], [], 'unknown'],
    ['an error from the start leaves it unknown', [E, E], ['0 failed'], 'unknown'],
  ] as const)('%s', (_what, series, kinds, is) => {
    const out = run(begin(null), [...series]);
    expect(out.kinds).toEqual(kinds);
    expect(out.state.condition.is).toBe(is);
  });

  it('keeps since when it has been quiet or firing, across a gap', () => {
    expect(run(begin(null), [N, N, X, N]).state.condition.since).toBe(iso(0));
    expect(run(begin(null), [N, H, E, H]).state.condition.since).toBe(iso(1));
  });

  it('numbers the starts within seven days', () => {
    const numbers = run(begin(null), [H, N, H, N, H, N, N, H, N, H]).events.flatMap(([n, e]) =>
      e.kind === 'fired' ? [[n, e.number]] : [],
    );
    // On day 7 the start of day 0 is a full week old and not counted any more; on day 9 that of day 2 is not.
    expect(numbers).toEqual([
      [0, 1],
      [2, 2],
      [4, 3],
      [7, 3],
      [9, 3],
    ]);
  });
});

describe('trouble', () => {
  it.each([
    ['two without data are not told', [X, X, N], []],
    ['the third in a row is, once', [X, X, X, X, X], ['2 no-data']],
    ['an answer in between starts the count again', [X, X, N, X, X], []],
    ['and lets it be told again', [X, X, X, N, X, X, X], ['2 no-data', '3 recovered', '6 no-data']],
    ['the reasons count together', [X, 'not-a-number', 'previous-zero'], ['2 no-data']],
    ['too few values are told like the others, once', [F, F, F, F, F], ['2 no-data']],
    ['they count toward the third', [F, F, X], ['2 no-data']],
    ['and can be the third', [X, X, F, X], ['2 no-data']],
    ['the first error is told, once', [E, E, E, N, E], ['0 failed', '3 recovered', '4 failed']],
    ['a change of kind starts the count again', [X, X, E, X, X, X], ['2 failed', '5 no-data']],
    [
      'each kind is told once until there is an answer',
      [E, X, X, X, E, X, X, X, E, N, E],
      ['0 failed', '3 no-data', '9 recovered', '10 failed'],
    ],
    ['recovery is not shown when nothing was told', [X, X, N], []],
    ['a firing outranks the recovery', [E, H], ['0 failed', '1 fired']],
  ] as const)('%s', (_what, series, kinds) => {
    expect(run(begin(null), [...series]).kinds).toEqual(kinds);
  });

  it('says that an alert is still collecting values', () => {
    expect(run(begin(null), [F, F, F]).events).toEqual([
      [2, { kind: 'no-data', tell: true, since: iso(0), reason: 'too-few-values' }],
    ]);
  });

  it('says since when and why, and which troubles are over', () => {
    expect(run(begin(null), [N, X, X, 'not-a-number', E, N]).events).toEqual([
      [3, { kind: 'no-data', tell: true, since: iso(1), reason: 'not-a-number' }],
      [4, { kind: 'failed', tell: true, since: iso(4) }],
      [5, { kind: 'recovered', tell: false, kinds: ['no-data', 'error'] }],
    ]);
  });
});

describe('a snooze', () => {
  const until = (end: number) => () => day(end);

  it.each([
    ['1: fires and recovers inside: nothing comes', [N, H, N, N, N], 3, []],
    ['2: fires inside and still holds after: told then', [N, H, H, H, H], 3, ['3 fired']],
    ['4: recovers inside and fires again after', [H, N, N, H], 3, ['3 fired']],
    ['fires inside, recovers, fires again inside', [H, N, H, H], 3, ['3 fired']],
    ['still holds after a gap at its end', [H, H, X, X, H], 2, ['4 fired']],
    ['recovers in a gap at its end: nothing comes', [H, H, X, X, N], 2, []],
    ['6: an error inside, over before the end', [N, E, N, N], 3, []],
    ['6: an error inside that lasts', [N, E, E, E, E], 3, ['3 failed']],
    ['no data inside that lasts', [X, X, X, X, X], 3, ['3 no-data']],
    ['no data that began inside, the third after', [N, N, X, X, X], 3, ['4 no-data']],
  ] as const)('%s', (_what, series, end, kinds) => {
    expect(run(begin(null), [...series], until(end)).kinds).toEqual(kinds);
  });

  it('2: tells with the true start, and its number then', () => {
    // The two starts are 23 and 20 days old when the snooze ends: the second is still "the second time in seven days".
    const series: Says[] = [N, H, N, N, H, ...Array<Says>(20).fill(H)];
    expect(run(begin(null), series, until(24)).events).toEqual([
      [24, { kind: 'fired', tell: true, since: iso(4), number: 2 }],
    ]);
  });

  it('3: an alert that was told before stays quiet until a new start', () => {
    const snoozed = (n: number) => (n >= 1 && n < 4 ? day(4) : null);
    expect(run(begin(null), [H, H, H, H, H, H], snoozed).kinds).toEqual(['0 fired']);
    // Its end is still shown, also inside the snooze: that is no message.
    expect(run(begin(null), [H, H, N, N, N, H], snoozed).kinds).toEqual(['0 fired', '2 resolved', '5 fired']);
  });

  it('5: is over at its very end, by the time a check ends and not when it began', () => {
    const fires = (now: Date) => step(begin(null), checkAt(day(0), H), now, day(1)).event?.kind;
    expect(fires(new Date(day(1).getTime() - 1))).toBeUndefined();
    expect(fires(day(1))).toBe('fired');
    expect(fires(day(2))).toBe('fired');
  });

  it('7: may last 30 days, and must end in the future', () => {
    requireSnooze(day(30), day(0));
    requireSnooze(new Date(START + 1), day(0));
    const refusal = (end: Date) => () => requireSnooze(end, day(0));
    expect(refusal(new Date(START + 30 * DAY + 1))).toThrow(
      expect.objectContaining({ status: 400, message: 'a snooze lasts at most 30 days' }),
    );
    for (const end of [day(0), day(-1), new Date(NaN)]) {
      expect(refusal(end)).toThrow(expect.objectContaining({ status: 400 }));
    }
  });
});

describe('a check that another has overtaken', () => {
  const at = (minutes: number) => new Date(START + minutes * 60_000);

  it.each([H, N, X, E] as const)('changes nothing when it says "%s"', (says) => {
    // Began at 10, ended at 40; meanwhile another ran from 20 to 21.
    for (const newer of [H, N, X, E] as const) {
      const state = step(begin(null), checkAt(at(20), newer), at(21), null).state;
      expect(step(state, checkAt(at(10), says), at(40), null)).toEqual({ state, event: null });
    }
  });

  it('counts when it ends first, and so does the newer one', () => {
    const slow = step(begin(null), checkAt(at(10), H), at(15), null);
    const newer = step(slow.state, checkAt(at(12), N), at(16), null);
    expect([slow.event?.kind, newer.event?.kind]).toEqual(['fired', 'resolved']);
  });

  it('counts once when the same check is given twice', () => {
    const first = step(begin(null), checkAt(at(10), X), at(11), null).state;
    expect(step(first, checkAt(at(10), X), at(12), null).state.trouble?.count).toBe(1);
  });

  it('does not count a check from before the look at the creation', () => {
    const state = begin(checkAt(at(10), N));
    expect(step(state, checkAt(at(5), H), at(30), null)).toEqual({ state, event: null });
  });
});

describe('begin', () => {
  it('knows a firing that was shown while the alert was created', () => {
    const shown = begin(checkAt(day(-1), H));
    expect(shown.condition).toEqual({ is: 'firing', since: iso(-1), known: true });
    expect(run(shown, [H, H]).kinds).toEqual([]);
    expect(run(shown, [H, N, H]).kinds).toEqual(['1 resolved', '2 fired']);
  });

  it.each([
    ['the next start is the second in seven days', H, [N, H], 1, 2],
    ['eight days later it is the first again', H, [N, N, N, N, N, N, N, H], 7, 1],
    ['a look that does not hold is no start', N, [N, H], 1, 1],
    ['nor is one without an answer', X, [N, H], 1, 1],
  ] as const)('counts a firing that was shown then: %s', (_what, look, series, start, number) => {
    // The look is on day -1.
    const fired = run(begin(checkAt(day(-1), look)), [...series]).events.filter(([, e]) => e.kind === 'fired');
    expect(fired).toEqual([[start, { kind: 'fired', tell: true, since: iso(start), number }]]);
  });

  it('knows nothing after a reset: a condition that holds is told', () => {
    expect(begin(null).condition).toEqual({ is: 'unknown', since: null, known: false });
    expect(run(begin(null), [H]).kinds).toEqual(['0 fired']);
  });

  it('is armed after "holds not", and unknown without trouble after a look without an answer', () => {
    expect(begin(checkAt(day(-1), N)).condition).toEqual({ is: 'quiet', since: iso(-1), known: false });
    for (const says of [X, E] as const) {
      expect(begin(checkAt(day(-1), says))).toMatchObject({ condition: { is: 'unknown' }, trouble: null });
    }
  });
});

describe('what starts the state again', () => {
  const query = { measures: ['m'], filters: [{ member: 'a.b', operator: 'equals', values: ['x', 'y'] }] };
  const made: Basis = {
    reportId: 7,
    measure: 'm',
    rule: { kind: 'level', is: 'above', line: 100 },
    queryHash: queryHash(query),
    identityHash: identityHash({ groups: ['sales', 'finance'], country: 'DE' }),
  };
  const now = (change: Partial<Basis>): Basis => ({ ...made, ...change });

  it.each<[string, Partial<Basis>]>([
    ['another report', { reportId: 8 }],
    ['another measure', { measure: 'n' }],
    ['another line', { rule: { kind: 'level', is: 'above', line: 101 } }],
    ['another side', { rule: { kind: 'level', is: 'below', line: 100 } }],
    ['another rule', { rule: { kind: 'unusual' } }],
    ['another query', { queryHash: queryHash({ ...query, filters: [] }) }],
    ['a filter value more', { queryHash: queryHash(JSON.parse(JSON.stringify(query).replace('"y"', '"y","z"'))) }],
    ['another country', { identityHash: identityHash({ groups: ['sales', 'finance'], country: 'FR' }) }],
    ['no country', { identityHash: identityHash({ groups: ['sales', 'finance'], country: null }) }],
    ['a group less', { identityHash: identityHash({ groups: ['sales'], country: 'DE' }) }],
    ['two groups made one', { identityHash: identityHash({ groups: ['sales,finance'], country: 'DE' }) }],
  ])('%s', (_what, change) => {
    expect(startsAgain(made, now(change), false)).toBe(true);
  });

  it('a pause, though nothing else differs', () => {
    expect(startsAgain(made, now({}), true)).toBe(true);
  });

  it('not the order of keys as Postgres gives them back, nor of the groups', () => {
    const same = now({
      rule: { line: 100, is: 'above', kind: 'level' },
      queryHash: queryHash({
        filters: [{ values: ['x', 'y'], operator: 'equals', member: 'a.b' }],
        measures: ['m'],
      }),
      identityHash: identityHash({ country: 'DE', groups: ['finance', 'sales', 'sales'] }),
    });
    expect(startsAgain(made, same, false)).toBe(false);
  });
});

describe('10,000 random series against a plainer count', () => {
  /** A small random generator (mulberry32), so that a failure can be repeated from its seed. */
  function random(seed: number): () => number {
    let a = seed;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const SEED = 20261222;
  const ALL = [H, H, N, N, X, X, F, E] as const;

  /** What should be told, read off the look on day -1 and the whole series: no state, only runs of checks. */
  function plainly(look: Says | null, series: readonly Says[], silent: readonly boolean[]): string[] {
    const out: string[] = [];
    const isAnswer = (s: Says | null | undefined) => s === H || s === N;
    const answers = [look, ...series].map((s, i) => ({ s, n: i - 1 })).filter(({ s }) => isAnswer(s));
    // Every run of "holds" among the answers is told at its first check that is not silenced, but for the one that the
    // look began. Its number counts the runs that began in the seven days up to its own first check, told or not.
    const runs = answers.filter(({ s }, i) => s === H && answers[i - 1]?.s !== H);
    for (const { n } of runs.filter((r) => r.n >= 0)) {
      const end = answers.find((a) => a.n > n && a.s === N)?.n ?? Infinity;
      const told = answers.find((a) => a.n >= n && a.n < end && !silent[a.n]);
      const number = runs.filter((r) => r.n <= n && r.n > n - 7).length;
      if (told) out.push(`${told.n} fired ${n} number ${number}`);
    }
    // Every stretch without an answer tells of each kind once.
    series.forEach((s, from) => {
      if (isAnswer(s) || (from > 0 && !isAnswer(series[from - 1]))) return;
      const next = series.findIndex((a, j) => j > from && isAnswer(a));
      const stretch = series.slice(from, next < 0 ? undefined : next);
      const error = stretch.findIndex((a, i) => a === E && !silent[from + i]);
      if (error >= 0) out.push(`${from + error} failed`);
      const third = stretch.findIndex(
        (a, i) => a !== E && !silent[from + i] && i >= 2 && stretch[i - 1] !== E && stretch[i - 2] !== E,
      );
      if (third >= 0) out.push(`${from + third} no-data`);
    });
    return out.sort();
  }

  it(`tells what the count says, seed ${SEED}`, () => {
    const next = random(SEED);
    const meanings = new Map<string, string>();
    let fired = 0;
    let silenced = 0;
    for (let round = 0; round < 10_000; round++) {
      const series = Array.from({ length: 1 + Math.floor(next() * 16) }, () => ALL[Math.floor(next() * 8)] ?? H);
      // Every second series has a snooze from one day to another.
      const from = round % 2 ? Math.floor(next() * series.length) : Infinity;
      const to = from + 1 + Math.floor(next() * 5);
      const silent = series.map((_, n) => n >= from && n < to);
      // The look while the alert was created, in turn for the series with a snooze and those without.
      const look = ([null, H, N, X, E] as const)[Math.floor(round / 2) % 5] ?? null;

      let state = begin(look && checkAt(day(-1), look));
      const told: string[] = [];
      const kinds: string[] = [];
      series.forEach((says, n) => {
        const check = checkAt(day(n), says);
        const until = n >= from ? day(to) : null;
        const out = step(frozen(state), check, day(n), until);
        // Written to JSON and read again, a state goes on as if it had never left.
        const written = JSON.stringify(state);
        const again = step(JSON.parse(written) as AlertState, check, day(n), until);
        expect(JSON.stringify(again)).toBe(JSON.stringify(out));
        // An overtaken check at any place changes nothing.
        const late = step(out.state, checkAt(day(n - 1), says), day(n), null);
        expect(late.state === out.state && late.event === null).toBe(true);
        state = out.state;
        const { event } = out;
        if (event) kinds.push(event.kind);
        if (event?.tell) {
          expect(silent[n]).toBe(false);
          const start =
            event.kind === 'fired' ? ` ${(Date.parse(event.since) - START) / DAY} number ${event.number}` : '';
          told.push(`${n} ${event.kind}${start}`);
        }
        // One text of a state never stands for two situations: the last answer, the run of trouble, what was told.
        const past = series.slice(0, n + 1);
        const isAnswer = (s: Says) => s === H || s === N;
        const last = past.findLastIndex(isAnswer);
        const kindOf = (s: Says) => (isAnswer(s) ? 'answer' : s === E ? 'error' : 'no-data');
        const tail = past.length - 1 - past.findLastIndex((s) => kindOf(s) !== kindOf(says));
        const known = plainly(look, past, silent).filter((t) => Number.parseInt(t) > last && !t.includes('fired'));
        const kindsTold = known.map((t) => t.split(' ')[1]).sort();
        const run = last >= 0 ? past[last] : look === H || look === N ? look : 'unknown';
        const meaning = JSON.stringify([n, run, kindOf(says), isAnswer(says) ? 0 : tail, kindsTold]);
        const key = JSON.stringify(state);
        expect(meanings.get(key) ?? meaning).toBe(meaning);
        meanings.set(key, meaning);
      });

      expect(told.sort(), `series ${round}: ${series.join(' ')}`).toEqual(plainly(look, series, silent));
      // Between two that fired there is always a "holds not" that was shown. A firing shown at the creation is the first.
      const conditions = kinds.filter((k) => k === 'fired' || k === 'resolved');
      const shown = look === H ? ['fired', ...conditions] : conditions;
      expect(shown.join(' ')).toMatch(/^(fired( resolved fired)*( resolved)?)?$/);
      if (from === Infinity) {
        const answers = [look, ...series].filter((s) => s === H || s === N);
        const starts = answers.filter((s, i) => s === H && answers[i - 1] !== H).length - (look === H ? 1 : 0);
        expect(kinds.filter((k) => k === 'fired')).toHaveLength(starts);
      } else silenced++;
      fired += conditions.filter((k) => k === 'fired').length;
    }
    expect(fired).toBeGreaterThan(10_000);
    expect(silenced).toBe(5_000);
    expect(meanings.size).toBeGreaterThan(1_000);
  }, 60_000);
});
