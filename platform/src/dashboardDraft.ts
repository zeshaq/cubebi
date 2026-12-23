// The allowlist mirrors requestFor in the dashboard editor. Paths are data,
// never forwarded to another handler or used as SQL.
import { acceptDashboard, type DashboardDocument } from './dashboardFormat.js';
import { withStoredZone, applyLayout, tileProjection, repack, withoutTiles } from './dashboardLayout.js';
import { HttpError } from './errors.js';
import { onlyKeys, parseDbId, requireString, type Body } from './validate.js';

function record(value: unknown): Body {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Invalid draft change');
  return value as Body;
}

export function draftChange(
  did: number,
  document: DashboardDocument,
  value: unknown,
  timeZones: readonly string[] = ['UTC'],
): DashboardDocument {
  const change = record(value);
  onlyKeys(change, ['method', 'path', 'body']);
  const { method, path } = change;
  const base = '/api/dashboards/' + did;
  if (method === 'PUT' && path === base) {
    const body = record(change.body);
    if ('layout' in body) {
      onlyKeys(body, ['layout']);
      return applyLayout(document, body.layout, timeZones);
    }
    onlyKeys(body, ['name', 'description', 'date_range']);
    const title = requireString(body, 'name');
    if (typeof body.description !== 'string' || !(body.date_range === null || typeof body.date_range === 'string'))
      throw new HttpError(400, 'Invalid dashboard metadata');
    return acceptDashboard(
      {
        ...document,
        title,
        description: body.description,
        settings: { ...document.settings, dateRange: body.date_range || null },
      },
      withStoredZone(document),
    );
  }
  const { ids, widths } = tileProjection(document);
  if (method === 'PUT' && path === base + '/order') {
    const body = record(change.body);
    onlyKeys(body, ['itemIds']);
    const next = body.itemIds;
    if (
      !Array.isArray(next) ||
      next.length !== ids.length ||
      new Set(next).size !== ids.length ||
      !next.every((id: unknown) => typeof id === 'number' && ids.includes(id))
    )
      throw new HttpError(400, 'Expected every tile once');
    return repack(
      document,
      (next as number[]).map((id) => ({ id, width: widths[ids.indexOf(id)]! })),
    );
  }
  if (typeof path === 'string' && path.startsWith(base + '/items/')) {
    const tile = parseDbId(path.slice((base + '/items/').length));
    if (!ids.includes(tile)) throw new HttpError(404, 'Tile not found');
    if (method === 'DELETE' && change.body === undefined)
      return acceptDashboard(withoutTiles(document, [tile]), withStoredZone(document));
    if (method === 'PUT') {
      const body = record(change.body);
      onlyKeys(body, ['width']);
      if (body.width !== 1 && body.width !== 2) throw new HttpError(400, 'Expected width 1 or 2');
      widths[ids.indexOf(tile)] = body.width;
      return repack(
        document,
        ids.map((id, i) => ({ id, width: widths[i]! })),
      );
    }
  }
  throw new HttpError(400, 'Unknown draft change');
}
