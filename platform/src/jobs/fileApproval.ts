import { createHash } from 'node:crypto';
import { HttpError } from '../errors.js';
import { roleHolds } from '../permissions.js';
import type { SessionRow } from '../sessionStore.js';
import { onlyKeys, type Body } from '../validate.js';
import { identityFor } from '../viewAs.js';
import { parseSources, type SummaryInput } from './summarySources.js';

type Recipient = Pick<SessionRow, 'userSub' | 'claims' | 'viewAs'> & { email?: string | null };
export type DashboardFile = {
  sources: SummaryInput['sources'];
  recipient: string;
} & ({ format: 'pdf' | 'png' } | { format: 'csv'; tiles: number[] });

export function canReceiveFile(owner: Recipient) {
  const identity = identityFor(owner);
  return (
    !!owner.userSub &&
    !!owner.email?.trim() &&
    identity.viewAs === null &&
    roleHolds(identity.role, 'content.download') &&
    roleHolds(identity.role, 'cube.query') &&
    roleHolds(identity.role, 'cube.meta')
  );
}

// Never take an address from the request. Only the local directory can pick
// the current verified destination. The old approval cannot follow a change.
export function fileApproval(value: unknown, owner: Recipient, stored: boolean): DashboardFile {
  if (!canReceiveFile(owner)) throw new HttpError(409, 'Dashboard file unavailable');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Invalid dashboard file');
  const input = value as Body;
  const { format } = input;
  if (format !== 'pdf' && format !== 'png' && format !== 'csv')
    throw new HttpError(400, 'Invalid dashboard file format');
  const keys = ['format', 'sources'];
  if (stored) keys.push('recipient');
  if (format === 'csv') keys.push('tiles');
  onlyKeys(input, keys);
  const recipient = createHash('sha256')
    .update(JSON.stringify([owner.userSub, owner.email]))
    .digest('hex');
  if (stored && input.recipient !== recipient) throw new HttpError(409, 'Review your account address and save again');
  const sources = parseSources(input.sources);
  if (format !== 'csv') return { format, sources, recipient };
  // The full source list still pins the entire dashboard. Only tiles in
  // the active tabs of the saved view should be present in this message.
  const { tiles } = input;
  const remaining = new Set(sources.map(({ itemId }) => itemId));
  if (!Array.isArray(tiles) || !tiles.length || tiles.length > remaining.size)
    throw new HttpError(400, 'Invalid CSV tiles');
  const approved = Array.from(tiles, (id: unknown) => {
    if (typeof id !== 'number' || !remaining.delete(id)) throw new HttpError(400, 'Invalid CSV tile');
    return id;
  });
  return { format, sources, recipient, tiles: approved.sort((a, b) => a - b) };
}
