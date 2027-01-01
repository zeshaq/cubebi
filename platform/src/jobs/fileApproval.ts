import { createHash } from 'node:crypto';
import { HttpError } from '../errors.js';
import { roleHolds } from '../permissions.js';
import type { SessionRow } from '../sessionStore.js';
import { onlyKeys, type Body } from '../validate.js';
import { identityFor } from '../viewAs.js';
import { parseSources, type SummaryInput } from './summarySources.js';

type Recipient = Pick<SessionRow, 'userSub' | 'claims' | 'viewAs'> & { email?: string | null };
export type DashboardFile = {
  format: 'pdf' | 'png';
  sources: SummaryInput['sources'];
  recipient: string;
};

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
  onlyKeys(input, stored ? ['format', 'sources', 'recipient'] : ['format', 'sources']);
  if (input.format !== 'pdf' && input.format !== 'png') throw new HttpError(400, 'Invalid dashboard file format');
  const recipient = createHash('sha256')
    .update(JSON.stringify([owner.userSub, owner.email]))
    .digest('hex');
  if (stored && input.recipient !== recipient) throw new HttpError(409, 'Review your account address and save again');
  return { format: input.format, sources: parseSources(input.sources), recipient };
}
