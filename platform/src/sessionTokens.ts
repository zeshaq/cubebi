// Only the server opens these credentials. The extra associated data separates the
// governed pair from a legacy opaque refresh token even when both look like JSON.
import type { Sealer } from './seal.js';
import type { Tokens } from './oidc.js';

type Pair = { refresh: string; access?: string; expires?: number };
const binding = (id: Buffer) => Buffer.concat([Buffer.from('governed-session-v1'), id]);

export function sealTokens(sealer: Sealer, id: Buffer, refresh: string, tokens: Tokens): Buffer {
  if (!tokens.subjectToken) return sealer.seal('refresh-token', Buffer.from(refresh), id);
  const pair = { refresh, ...tokens.subjectToken };
  return sealer.seal('refresh-token', Buffer.from(JSON.stringify(pair)), binding(id));
}

export function openTokens(sealer: Sealer, id: Buffer, encrypted: Buffer): Pair | null {
  const raw = sealer.open('refresh-token', encrypted, id);
  if (raw) return { refresh: raw.toString('utf8') };
  const data = sealer.open('refresh-token', encrypted, binding(id));
  if (!data) return null;
  try {
    const pair = JSON.parse(data.toString('utf8')) as Pair;
    if (
      typeof pair.refresh === 'string' &&
      pair.refresh &&
      typeof pair.access === 'string' &&
      pair.access &&
      Number.isSafeInteger(pair.expires)
    )
      return pair;
  } catch {
    // No parse error, credentials or session identifier reaches the caller.
  }
  return null;
}
