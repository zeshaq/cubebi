// Saving a dashboard checks visible field roles against the editor's Cube metadata.
// Offline format validation stays independent of the network.
import { cubeTokenFor, mintRequestId } from './cubeProxy.js';
import { allWidgets, type DashboardDocument } from './dashboardFormat.js';
import { HttpError } from './errors.js';
import { roleHolds } from './permissions.js';
import type { SessionRow } from './sessionStore.js';
import { identityFor } from './viewAs.js';

type Session = Pick<SessionRow, 'userSub' | 'claims' | 'viewAs'>;
type Server = { cubeUrl: string; cubeApiSecret: string } | { metadata(session: SessionRow): Promise<unknown> };
type Field = { name: string; type?: string; public?: boolean; isVisible?: boolean; synthetic?: boolean };
type Cube = { public?: boolean; dimensions?: Field[]; measures?: Field[] };

async function fieldRoles(session: Session, config: Server): Promise<Map<string, string>> {
  const identity = identityFor(session);
  if (!roleHolds(identity.role, 'cube.meta')) throw new HttpError(403, 'Metadata access required');
  try {
    let data: unknown;
    if ('metadata' in config) {
      if (!('idHash' in session) || session.viewAs != null) throw new Error();
      data = await config.metadata(session as SessionRow);
    } else {
      const response = await fetch(config.cubeUrl + '/cubejs-api/v1/meta', {
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
        headers: {
          Authorization: cubeTokenFor(session, identity.realRole, config.cubeApiSecret, Math.floor(Date.now() / 1000)),
          'x-request-id': mintRequestId(undefined),
        },
      });
      if (!response.ok) throw new Error();
      data = await response.json();
    }
    const { cubes } = data as { cubes: Cube[] };
    if (!Array.isArray(cubes)) throw new Error();
    const roles = new Map<string, string>();
    for (const cube of cubes) {
      if (cube.public === false) continue;
      for (const role of ['measures', 'dimensions'] as const) {
        for (const field of cube[role] ?? []) {
          if (field.public === false || field.isVisible === false || field.synthetic) continue;
          if (role === 'dimensions' && field.type === 'time') continue;
          roles.set(field.name, role);
        }
      }
    }
    return roles;
  } catch {
    throw new HttpError(503, 'Cannot check switcher fields. Try again later.');
  }
}

export async function checkFieldSwitchers(
  document: DashboardDocument,
  session: Session | undefined,
  config?: Server,
): Promise<void> {
  let roles: Map<string, string> | undefined;
  for (const { widget, path } of allWidgets(document)) {
    if (widget.type !== 'field-switcher') continue;
    if (!session || !config) throw new HttpError(503, 'Cannot check switcher fields. Try again later.');
    roles ??= await fieldRoles(session, config);
    const first = roles.get(widget.members[0] ?? '');
    if (!first || widget.members.some((member) => roles?.get(member) !== first))
      throw new HttpError(400, path + '/members must all be available measures or all available non-time dimensions');
  }
}
