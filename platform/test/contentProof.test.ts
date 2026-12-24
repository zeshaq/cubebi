import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ContentProofs } from '../src/contentProof.js';

const sha256Hex = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');
const challengeFor = (verifier: string, digest: string): string => sha256Hex(`${verifier}:${digest}`);

const SESSION_A = 'a'.repeat(64);
const SESSION_B = 'b'.repeat(64);
const VERIFIER = '0123456789abcdef'.repeat(4);
const DIGEST = 'fedcba9876543210'.repeat(4);
const OTHER_VERIFIER = 'ab'.repeat(32);
const OTHER_DIGEST = 'cd'.repeat(32);
const TTL_MS = 60_000;

function fakeClock(start = 1_000) {
  let at = start;
  return {
    now: () => at,
    set: (value: number) => {
      at = value;
    },
  };
}
function issued(start = 1_000) {
  const clock = fakeClock(start);
  const proofs = new ContentProofs(clock.now);
  const challenge = challengeFor(VERIFIER, DIGEST);
  const code = proofs.issue(SESSION_A, challenge);
  return { clock, proofs, challenge, code };
}
it('returns each session its own hash when proofs are redeemed out of issue order', () => {
  const clock = fakeClock();
  const proofs = new ContentProofs(clock.now);
  const codeA = proofs.issue(SESSION_A, challengeFor(VERIFIER, DIGEST));
  const codeB = proofs.issue(SESSION_B, challengeFor(OTHER_VERIFIER, OTHER_DIGEST));
  expect(proofs.redeem(codeB, OTHER_VERIFIER, OTHER_DIGEST)).toBe(SESSION_B);
  expect(proofs.redeem(codeA, VERIFIER, DIGEST)).toBe(SESSION_A);
});
describe('timing', () => {
  it('redeems immediately and one millisecond before the 60-second limit', () => {
    const first = issued();
    expect(first.proofs.redeem(first.code, VERIFIER, DIGEST)).toBe(SESSION_A);

    const second = issued();
    second.clock.set(1_000 + TTL_MS - 1);
    expect(second.proofs.redeem(second.code, VERIFIER, DIGEST)).toBe(SESSION_A);
  });

  it('rejects at exactly 60 seconds and afterwards', () => {
    const atLimit = issued();
    atLimit.clock.set(1_000 + TTL_MS);
    expect(atLimit.proofs.redeem(atLimit.code, VERIFIER, DIGEST)).toBeUndefined();

    const afterLimit = issued();
    afterLimit.clock.set(1_000 + TTL_MS + 1);
    expect(afterLimit.proofs.redeem(afterLimit.code, VERIFIER, DIGEST)).toBeUndefined();
  });

  it('does not revive an expired code when the clock moves back', () => {
    const { clock, proofs, code } = issued();
    clock.set(1_000 + TTL_MS);
    expect(proofs.redeem(code, VERIFIER, DIGEST)).toBeUndefined();
    clock.set(1_000);
    expect(proofs.redeem(code, VERIFIER, DIGEST)).toBeUndefined();
  });
  it('gives each code its own window from its own issue time', () => {
    const clock = fakeClock(1_000);
    const proofs = new ContentProofs(clock.now);
    const challenge = challengeFor(VERIFIER, DIGEST);
    const old = proofs.issue(SESSION_A, challenge);
    clock.set(31_000);
    const fresh = proofs.issue(SESSION_A, challenge);
    clock.set(1_000 + TTL_MS);
    expect(proofs.redeem(old, VERIFIER, DIGEST)).toBeUndefined();
    expect(proofs.redeem(fresh, VERIFIER, DIGEST)).toBe(SESSION_A);
  });
});

describe('replay', () => {
  it('consumes the code on a successful redeem', () => {
    const { proofs, code } = issued();
    expect(proofs.redeem(code, VERIFIER, DIGEST)).toBe(SESSION_A);
    expect(proofs.redeem(code, VERIFIER, DIGEST)).toBeUndefined();
    expect(proofs.redeem(code, VERIFIER, DIGEST)).toBeUndefined();
  });
  it('burns the code on a proof mismatch', () => {
    for (const [verifier, digest] of [
      [OTHER_VERIFIER, DIGEST],
      [VERIFIER, OTHER_DIGEST],
    ] as const) {
      const { proofs, code } = issued();
      expect(proofs.redeem(code, verifier, digest)).toBeUndefined();
      expect(proofs.redeem(code, VERIFIER, DIGEST)).toBeUndefined();
    }
  });
});
