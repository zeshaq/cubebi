import { describe, expect, it } from 'vitest';
import { RenderTickets } from '../src/renderTicket.js';

function fakeClock(start = 0) {
  let at = start;
  return {
    now: () => at,
    set: (value: number) => {
      at = value;
    },
  };
}

describe('RenderTickets', () => {
  it('issues a 64-char lowercase hex token that reads back the stored value', () => {
    const tickets = new RenderTickets<{ id: string }>();
    const value = { id: 'made-up' };
    const token = tickets.issue(value);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(tickets.read(token)).toBe(value);
    expect(tickets.issue(value)).not.toBe(token);
  });

  it('keeps distinct tickets independent', () => {
    const tickets = new RenderTickets<string>();
    const first = tickets.issue('first');
    const second = tickets.issue('second');
    expect(tickets.read(first)).toBe('first');
    expect(tickets.read(second)).toBe('second');
  });

  it('expires after two minutes', () => {
    const clock = fakeClock(1_000);
    const tickets = new RenderTickets<string>(clock.now);
    const token = tickets.issue('value');
    clock.set(1_000 + 119_999);
    expect(tickets.read(token)).toBe('value');
    clock.set(1_000 + 120_000);
    expect(tickets.read(token)).toBeUndefined();
    // The expired entry is removed, so moving the clock back does not revive it.
    clock.set(1_000);
    expect(tickets.read(token)).toBeUndefined();
  });

  it('allows 200 reads and refuses the 201st', () => {
    const tickets = new RenderTickets<number>();
    const token = tickets.issue(42);
    for (let i = 0; i < 200; i++) expect(tickets.read(token)).toBe(42);
    expect(tickets.read(token)).toBeUndefined();
    expect(tickets.read(token)).toBeUndefined();
  });

  it('revokes only the named ticket', () => {
    const tickets = new RenderTickets<string>();
    const kept = tickets.issue('kept');
    const revoked = tickets.issue('revoked');
    tickets.revoke(revoked);
    expect(tickets.read(revoked)).toBeUndefined();
    expect(tickets.read(kept)).toBe('kept');
    expect(() => tickets.revoke(revoked)).not.toThrow();
    expect(() => tickets.revoke('0'.repeat(64))).not.toThrow();
  });

  it('rejects malformed and unknown tokens without throwing', () => {
    const tickets = new RenderTickets<string>();
    const token = tickets.issue('value');
    for (const bad of ['', 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64), 'A'.repeat(64), ` ${token}`, `${token} `]) {
      expect(tickets.read(bad)).toBeUndefined();
      expect(() => tickets.revoke(bad)).not.toThrow();
    }
    expect(tickets.read(null as unknown as string)).toBeUndefined();
    expect(tickets.read('0'.repeat(64))).toBeUndefined();
    expect(tickets.read(token)).toBe('value');
  });

  it('cleans up expired tickets when issuing new ones', () => {
    const clock = fakeClock();
    const tickets = new RenderTickets<string>(clock.now);
    const old = tickets.issue('old');
    clock.set(120_000);
    const fresh = tickets.issue('fresh');
    expect(tickets.read(old)).toBeUndefined();
    expect(tickets.read(fresh)).toBe('fresh');
  });
});
