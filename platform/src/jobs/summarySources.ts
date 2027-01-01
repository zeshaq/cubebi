import type pg from 'pg';
import { parseChatDashboard } from '../chatDashboard.js';
import { contentIdentity, loadContent, reportObject, type ReportRow } from '../contentAccess.js';
import { HttpError } from '../errors.js';
import { roleHolds } from '../permissions.js';
import type { SessionRow } from '../sessionStore.js';
import { onlyKeys, referenceField, type Body } from '../validate.js';

export type SummaryInput = {
  dashboard: NonNullable<ReturnType<typeof parseChatDashboard>>;
  sources: { itemId: number; reportId: number; version: number }[];
};

function bad(): never {
  throw new HttpError(400, 'Invalid dashboard summary');
}

function object(value: unknown, keys: string[]): Body {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad();
  const body = value as Body;
  onlyKeys(body, keys);
  return body;
}

export function parseSummaryInput(value: unknown): SummaryInput {
  const body = object(value, ['dashboard', 'sources']);
  const dashboard = parseChatDashboard(body.dashboard);
  if (!dashboard?.tiles.length || !dashboard.fields) bad();
  for (const names of dashboard.fields) {
    if (!names?.length) bad();
  }
  if (!Array.isArray(body.sources) || body.sources.length !== dashboard.tiles.length) bad();

  // Preserve the display order of the metadata. Only the access check uses item order.
  const sources = parseSources(body.sources);
  const input = { dashboard, sources };
  if (Buffer.byteLength(JSON.stringify(input)) > 64 * 1024) bad();
  return input;
}

// Both summaries and file attachments require explicit, complete report revisions.
export function parseSources(input: unknown) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 40) bad();
  const seen = new Set<number>();
  const sources = Array.from(input, (value: unknown) => {
    const source = object(value, ['itemId', 'reportId', 'version']);
    const itemId = referenceField(source, 'itemId') ?? bad();
    const reportId = referenceField(source, 'reportId') ?? bad();
    const version = referenceField(source, 'version') ?? bad();
    if (seen.has(itemId)) bad();
    seen.add(itemId);
    return { itemId, reportId, version };
  });
  sources.sort((a, b) => a.itemId - b.itemId);
  return sources;
}

type Tile = Omit<ReportRow, 'query' | 'query_kind'> & {
  dashboard_id: number;
  item_id: number;
  version: number | null;
  query_kind: string | null;
};

// Run in the caller's snapshot. Keep even missing or non-JSON reports in the
// comparison so an extra, inaccessible tile can never disappear from the check.
export async function currentReportSources(
  db: pg.PoolClient,
  owner: Pick<SessionRow, 'userSub' | 'claims' | 'viewAs'>,
  checks: ReadonlyMap<number, Pick<SummaryInput, 'sources'>>,
): Promise<Set<number>> {
  if (!checks.size) return new Set();
  const who = contentIdentity(owner);
  if (!who.sub || who.sub !== owner.userSub || who.role === 'viewer' || !roleHolds(who.role, 'cube.query'))
    return new Set();

  const { rows } = await db.query<Tile>(
    `SELECT i.dashboard_id, i.id AS item_id, i.report_id AS id, r.version, r.query_kind, r.folder_id, r.owner_sub
     FROM dashboard_items i LEFT JOIN reports r ON r.id = i.report_id
     WHERE i.dashboard_id = ANY($1::int[]) ORDER BY i.dashboard_id, i.id`,
    [[...checks.keys()]],
  );
  if (!rows.length) return new Set();
  const access = await loadContent(db, rows.map(reportObject));
  return matchingSummarySources(checks, rows, (row) => access.mayView(who, reportObject(row)));
}

/** Compare the complete, item-ordered result set without filtering out hidden tiles. */
export function matchingSummarySources(
  checks: ReadonlyMap<number, Pick<SummaryInput, 'sources'>>,
  rows: readonly Tile[],
  mayView: (row: Tile) => boolean,
): Set<number> {
  const current = new Set<number>();
  const grouped = new Map<number, Tile[]>();
  for (const row of rows) {
    const tiles = grouped.get(row.dashboard_id);
    if (tiles) tiles.push(row);
    else grouped.set(row.dashboard_id, [row]);
  }
  for (const [id, tiles] of grouped) {
    const sources = checks.get(id)?.sources;
    if (!sources || sources.length !== tiles.length) continue;
    const matches = tiles.every((tile, index) => {
      const source = sources[index];
      return (
        source?.itemId === tile.item_id &&
        source.reportId === tile.id &&
        source.version === tile.version &&
        tile.query_kind === 'json' &&
        mayView(tile)
      );
    });
    if (matches) current.add(id);
  }
  return current;
}
