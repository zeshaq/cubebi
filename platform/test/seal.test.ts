import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SEAL_LABELS, SEAL_OVERHEAD, SEAL_VERSION, Sealer, type SealPurpose } from '../src/seal.js';

// Made-up keys and values, generated for this run; none of them is a real secret.
const key = randomBytes(32);
const sealer = new Sealer(key);
const PLAIN = Buffer.from('made-up refresh token for a unit test', 'utf8');
const AD = randomBytes(32); // stands in for a row's id_hash
const PURPOSES: SealPurpose[] = ['refresh-token', 'signin-cookie', 'signed-out-marker'];

describe('sealing', () => {
  it('opens what it sealed, for every purpose', () => {
    for (const p of PURPOSES) {
      const sealed = sealer.seal(p, PLAIN, AD);
      expect(sealer.open(p, sealed, AD)?.equals(PLAIN)).toBe(true);
    }
  });

  it('has the layout version || 96-bit nonce || ciphertext || 128-bit tag, version 1', () => {
    const sealed = sealer.seal('refresh-token', PLAIN, AD);
    expect(SEAL_VERSION).toBe(1);
    expect(sealed[0]).toBe(1);
    expect(sealed.length).toBe(SEAL_OVERHEAD + PLAIN.length);
    expect(SEAL_OVERHEAD).toBe(1 + 12 + 16);
    expect(sealed.includes(PLAIN)).toBe(false);
  });

  it('uses a new random nonce every time, so the same value never seals the same way twice', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) seen.add(sealer.seal('refresh-token', PLAIN, AD).toString('hex'));
    expect(seen.size).toBe(50);
    const nonces = new Set([...seen].map((h) => h.slice(2, 26)));
    expect(nonces.size).toBe(50);
  });

  it('has one HKDF label per use, all different', () => {
    expect(Object.keys(SEAL_LABELS).sort()).toEqual([...PURPOSES].sort());
    expect(new Set(Object.values(SEAL_LABELS)).size).toBe(PURPOSES.length);
  });

  it('opens an empty plaintext too', () => {
    const sealed = sealer.seal('signin-cookie', Buffer.alloc(0), AD);
    expect(sealed.length).toBe(SEAL_OVERHEAD);
    expect(sealer.open('signin-cookie', sealed, AD)?.length).toBe(0);
  });

  it('refuses a session key that is not 32 bytes', () => {
    expect(() => new Sealer(randomBytes(31))).toThrow();
    expect(() => new Sealer(randomBytes(33))).toThrow();
  });
});

describe('refusals: open() answers null, never throws', () => {
  const sealed = sealer.seal('refresh-token', PLAIN, AD);

  it('a wrong key', () => {
    expect(new Sealer(randomBytes(32)).open('refresh-token', sealed, AD)).toBeNull();
  });

  it('a key that differs in one bit', () => {
    const near = Buffer.from(key);
    near[0] = (near[0] ?? 0) ^ 1;
    expect(new Sealer(near).open('refresh-token', sealed, AD)).toBeNull();
  });

  it('another purpose (the key derived with another label)', () => {
    for (const p of PURPOSES.filter((x) => x !== 'refresh-token')) expect(sealer.open(p, sealed, AD)).toBeNull();
  });

  it('wrong associated data: another row, one changed byte of it, none, a longer one', () => {
    expect(sealer.open('refresh-token', sealed, randomBytes(32))).toBeNull();
    const near = Buffer.from(AD);
    near[31] = (near[31] ?? 0) ^ 0x80;
    expect(sealer.open('refresh-token', sealed, near)).toBeNull();
    expect(sealer.open('refresh-token', sealed, Buffer.alloc(0))).toBeNull();
    expect(sealer.open('refresh-token', sealed, Buffer.concat([AD, Buffer.from([0])]))).toBeNull();
  });

  it('one changed byte anywhere (every byte, every bit position in turn)', () => {
    let opened = 0;
    for (let i = 0; i < sealed.length; i++) {
      for (let bit = 0; bit < 8; bit++) {
        const changed = Buffer.from(sealed);
        changed[i] = (changed[i] ?? 0) ^ (1 << bit);
        if (sealer.open('refresh-token', changed, AD) !== null) opened++;
      }
    }
    expect(opened).toBe(0);
  });

  it('an old or unknown version byte, even when the rest is a valid version-1 value', () => {
    for (const v of [0, 2, 0x7f, 0xff]) {
      const changed = Buffer.from(sealed);
      changed[0] = v;
      expect(sealer.open('refresh-token', changed, AD)).toBeNull();
    }
  });

  it('a truncated value: every length shorter than the whole', () => {
    for (let n = 0; n < sealed.length; n++) {
      expect(sealer.open('refresh-token', sealed.subarray(0, n), AD)).toBeNull();
    }
  });

  it('a value with bytes added at the end', () => {
    expect(sealer.open('refresh-token', Buffer.concat([sealed, Buffer.from([0])]), AD)).toBeNull();
  });

  it('two sealed values spliced together (the nonce of one, the body and tag of the other)', () => {
    const other = sealer.seal('refresh-token', PLAIN, AD);
    const spliced = Buffer.concat([other.subarray(0, 13), sealed.subarray(13)]);
    expect(sealer.open('refresh-token', spliced, AD)).toBeNull();
  });
});

describe('text values (cookies)', () => {
  const NAME = 'cubebi_signin';

  it('opens what sealText made, bound to the cookie name', () => {
    const v = sealer.sealText('signin-cookie', '{"state":"made-up"}', NAME);
    expect(v).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(sealer.openText('signin-cookie', v, NAME)).toBe('{"state":"made-up"}');
  });

  it('refuses another cookie name, another purpose, another key', () => {
    const v = sealer.sealText('signin-cookie', 'x', NAME);
    expect(sealer.openText('signin-cookie', v, 'cubebi_signed_out')).toBeNull();
    expect(sealer.openText('signed-out-marker', v, NAME)).toBeNull();
    expect(new Sealer(randomBytes(32)).openText('signin-cookie', v, NAME)).toBeNull();
  });

  it('refuses a value that is not base64url, or not its only spelling', () => {
    const v = sealer.sealText('signin-cookie', 'x', NAME);
    for (const bad of [
      '',
      `${v}=`,
      `${v.slice(0, -1)}+`,
      `${v} `,
      `+${v.slice(1)}`,
      `/${v.slice(1)}`,
      'not base64url!',
    ]) {
      expect(sealer.openText('signin-cookie', bad, NAME)).toBeNull();
    }
    // Every other last character: either another value (refused by the tag) or another spelling (refused before).
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    for (const c of alphabet) {
      if (c === v.slice(-1)) continue;
      expect(sealer.openText('signin-cookie', v.slice(0, -1) + c, NAME)).toBeNull();
    }
  });

  it('refuses a truncated text value', () => {
    const v = sealer.sealText('signin-cookie', 'made-up', NAME);
    for (let n = 0; n < v.length; n++) expect(sealer.openText('signin-cookie', v.slice(0, n), NAME)).toBeNull();
  });
});

describe('known answers: values sealed by this code must keep opening', () => {
  // Pinned vectors (G1 review of plan 1.3 package 1, note 4). Each was generated once, on 2026-12-06, by seal() of this
  // version of src/seal.ts with the key and associated data below, and is written here as it came out. If one stops
  // opening, the HKDF salt, a label, the version byte or the layout changed, and every value sealed before the change
  // (every session's refresh token) would stop opening at the next deploy. Never regenerate them to make a change
  // pass; a deliberate change of format is a new version byte.
  //
  // MADE-UP TEST KEY, NOT A SECRET: the bytes 0x00, 0x01, ..., 0x1f. It is used nowhere but in this test.
  const MADE_UP_TEST_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
  const KNOWN_PLAINTEXT = 'cubebi known-answer test: made-up plaintext';
  const VECTORS: [SealPurpose, string, string][] = [
    [
      'refresh-token',
      'made-up id_hash',
      'AbthUhcbpWL7C1ff6d1c42k0s8r7judKLOM6lBHRwtwA29AV4GPVZ0V1F2BKyEwDdZ3pv1RoPmtHp1_NcsZMC9PJAbvyZey8',
    ],
    [
      'signin-cookie',
      'cubebi_signin',
      'AYw74x4nhR3NmmItXQvZX7d1No4phSXCvf2mzruI7pBYFu_PJhMm_3d-Z942Cbnq7unK9SLVRs_tK-krJ7EHwnqFNqHybgaj',
    ],
    [
      'signed-out-marker',
      'cubebi_signed_out',
      'AZyPEESwNtzdBIAPGxnjI1ABbjs4P5We0u73IwdwfR1sFi43NWGm5oHNgbxIajWTNyaFaNZcdUEjJTpVM6_XoU3oD_QKzK3z',
    ],
  ];
  const known = new Sealer(MADE_UP_TEST_KEY);

  it.each(VECTORS)('%s: the pinned value opens to the known plaintext', (purpose, ad, sealed) => {
    expect(known.open(purpose, Buffer.from(sealed, 'base64url'), Buffer.from(ad, 'utf8'))?.toString('utf8')).toBe(
      KNOWN_PLAINTEXT,
    );
    expect(known.openText(purpose, sealed, ad)).toBe(KNOWN_PLAINTEXT);
  });

  it('each pinned value opens only for its own purpose', () => {
    for (const [purpose, ad, sealed] of VECTORS) {
      for (const other of PURPOSES.filter((p) => p !== purpose)) {
        expect(known.openText(other, sealed, ad)).toBeNull();
      }
    }
  });
});
