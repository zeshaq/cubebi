// Sealing: authenticated encryption of the values the platform must keep but nobody else may read or change (the
// refresh token in the sessions table; the sign-in cookie and the signed-out marker of package 2). Plan 1.3, package 1
// step 3; ADR 0025.
//
// - One key per use, derived from CUBEBI_SESSION_KEY with HKDF-SHA256 and a fixed `info` label per purpose, so a value
//   sealed for one use never opens as another.
// - AES-256-GCM with a random 96-bit nonce for every seal, and associated data that names where the value belongs (the
//   row's id_hash for a refresh token, the cookie's name for a cookie), so a sealed value moved to another row or
//   another cookie does not open.
// - A version byte first. It is part of the associated data too, so it cannot be changed without the value failing
//   to open. Only version 1 opens; an old or unknown version is refused, never guessed.
// - Only Node's crypto: one hkdfSync call per derived key, one AES-256-GCM cipher (or decipher) per value. Nothing is
//   written by hand that the library does.
//
// Changing CUBEBI_SESSION_KEY changes every derived key: every sealed value stops opening, which ends every session at
// its next load and every sign-in in progress. That is the rotation.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/** What a value is sealed for. Each purpose has its own key. */
export type SealPurpose = 'refresh-token' | 'signin-cookie' | 'signed-out-marker';

/** The HKDF `info` label of each purpose. Never change a label: it would end every value sealed under it. */
export const SEAL_LABELS: Readonly<Record<SealPurpose, string>> = {
  'refresh-token': 'cubebi seal v1: refresh token',
  'signin-cookie': 'cubebi seal v1: sign-in cookie',
  'signed-out-marker': 'cubebi seal v1: signed-out marker',
};

// NEVER CHANGE what version 1 is: the salt, the labels above, the hash and key length of HKDF, the nonce and tag
// lengths, the layout (version byte, nonce, ciphertext, tag, in that order) and the associated data (the version byte
// followed by the caller's associated data). Every value sealed so far (every session's refresh token) would stop
// opening at the next deploy, and the known-answer test in test/seal.test.ts would fail. A change of any of these is a
// new version byte beside version 1, which keeps opening as it does now, with new pinned vectors beside the old ones,
// never a replacement of them.

/** HKDF's salt: fixed, so the same key always derives the same sealing keys. Never change it (see above). */
const HKDF_SALT = Buffer.from('cubebi session key', 'utf8');
/** The version byte of the only format there is. A new format gets a new number; 1 keeps its meaning. */
export const SEAL_VERSION = 1;
/** The nonce length of version 1 (96 bits). Never change it (see above). */
const NONCE_BYTES = 12;
/** The tag length of version 1 (128 bits). Never change it (see above). */
const TAG_BYTES = 16;
/** The shortest sealed value: version, nonce and tag around an empty plaintext. */
export const SEAL_OVERHEAD = 1 + NONCE_BYTES + TAG_BYTES;

/** Seals and opens values with keys derived from one 32-byte session key. */
export class Sealer {
  readonly #keys: Readonly<Record<SealPurpose, Buffer>>;

  constructor(sessionKey: Buffer) {
    if (sessionKey.length !== 32) throw new Error('the session key must be 32 bytes');
    const derive = (purpose: SealPurpose): Buffer =>
      Buffer.from(hkdfSync('sha256', sessionKey, HKDF_SALT, Buffer.from(SEAL_LABELS[purpose], 'utf8'), 32));
    this.#keys = {
      'refresh-token': derive('refresh-token'),
      'signin-cookie': derive('signin-cookie'),
      'signed-out-marker': derive('signed-out-marker'),
    };
  }

  /**
   * Seals the plaintext for the purpose, bound to the associated data: version || nonce || ciphertext || tag, with
   * version || associatedData as GCM's associated data. This layout and binding are version 1's; never change them
   * (see the comment above HKDF_SALT).
   */
  seal(purpose: SealPurpose, plaintext: Buffer, associatedData: Buffer): Buffer {
    const version = Buffer.from([SEAL_VERSION]);
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.#keys[purpose], nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.concat([version, associatedData]));
    const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([version, nonce, body, cipher.getAuthTag()]);
  }

  /**
   * Opens a sealed value, or answers null: a wrong key or purpose, other associated data, any changed byte, an old or
   * unknown version byte, a value cut short. It never throws and never says which of these it was.
   */
  open(purpose: SealPurpose, sealed: Buffer, associatedData: Buffer): Buffer | null {
    if (sealed.length < SEAL_OVERHEAD || sealed[0] !== SEAL_VERSION) return null;
    const nonce = sealed.subarray(1, 1 + NONCE_BYTES);
    const body = sealed.subarray(1 + NONCE_BYTES, sealed.length - TAG_BYTES);
    const tag = sealed.subarray(sealed.length - TAG_BYTES);
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.#keys[purpose], nonce, { authTagLength: TAG_BYTES });
      decipher.setAAD(Buffer.concat([sealed.subarray(0, 1), associatedData]));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]);
    } catch {
      return null;
    }
  }

  /** seal() for text, as base64url (a cookie value). */
  sealText(purpose: SealPurpose, plaintext: string, associatedData: string): string {
    return this.seal(purpose, Buffer.from(plaintext, 'utf8'), Buffer.from(associatedData, 'utf8')).toString(
      'base64url',
    );
  }

  /** open() for a base64url value made by sealText; null on anything that is not one. */
  openText(purpose: SealPurpose, sealed: string, associatedData: string): string | null {
    if (!/^[A-Za-z0-9_-]+$/.test(sealed)) return null;
    const bytes = Buffer.from(sealed, 'base64url');
    // Only the one spelling sealText makes: base64url decoding ignores the spare bits of the last character.
    if (bytes.toString('base64url') !== sealed) return null;
    const opened = this.open(purpose, bytes, Buffer.from(associatedData, 'utf8'));
    return opened === null ? null : opened.toString('utf8');
  }
}
