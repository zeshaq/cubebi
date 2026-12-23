// Sharing decisions for the client (plan 1.6 package 5, task 1.6.4): levels, grant bodies, the warnings of the move
// picker, the choice at creation and the "Shared with me" list. The server decides who may do what; this file only
// turns the server's answers into what the pages show. No imports, so Node's test runner loads it as it is.

export const LEVELS = ['view', 'edit', 'full'];
export const LEVEL_LABELS = { view: 'Can view', edit: 'Can edit', full: 'Full access' };

const PLURALS = { report: 'reports', dashboard: 'dashboards', folder: 'folders' };

export function grantsPath(kind, id) {
  return `/api/${PLURALS[kind]}/${id}/grants`;
}

export function principalKey(grant) {
  return grant.principal_type === 'everyone' ? 'everyone' : `${grant.principal_type}:${grant.principal ?? ''}`;
}

export function principalLabel(grant) {
  if (grant.principal_type === 'everyone') return 'Everyone';
  if (grant.principal_type === 'group') return `Group: ${grant.principal}`;
  return grant.username || 'A person';
}

export function levelRank(level) {
  return LEVELS.indexOf(level);
}

/** The inherited level of a principal, or null when no folder above grants it. */
export function inheritedLevel(inherited, grant) {
  const key = principalKey(grant);
  return inherited?.find((entry) => principalKey(entry) === key)?.level ?? null;
}

/** Setting `level` below what the principal already inherits needs the server's narrow confirmation. */
export function needsNarrow(inherited, grant, level) {
  const above = inheritedLevel(inherited, grant);
  return above !== null && level !== null && levelRank(level) < levelRank(above);
}

export function grantBody({ principal_type, principal, level, narrow = false }) {
  return { principal_type, principal: principal_type === 'everyone' ? null : principal, level, ...(narrow ? { narrow: true } : {}) };
}

/** A level above view only works as far as the person's role allows. */
export function levelCapNote(level) {
  return level && level !== 'view'
    ? 'Levels above Can view work only as far as each person’s role allows.'
    : '';
}

/** Whether a change to this grant could lock the caller out of the item. */
export function isSelfGrant(grant, me) {
  return Boolean(me?.sub) && grant.principal_type === 'user' && grant.principal === me.sub;
}

export const SELF_LOCKOUT = 'This grant is yours. CubeBI will refuse a change that would remove your own full access.';

// ---- The choice at creation -----------------------------------------------------------------------------------------

export const CREATE_CHOICES = [
  { id: 'private', label: 'Only me' },
  { id: 'view', label: 'Everyone can view' },
];
export const CREATE_FORCED = { id: 'full', label: 'Everyone, full access' };
export const CREATE_FORCED_REASON = 'While viewing as this role, you cannot own new content. Everyone must have full access.';
export const CREATE_IN_FOLDER = 'The new folder has the access of the folder around it.';

/** Under a view-as context whose role is not Admin, private and view creations would be refused. */
export function isForcedCreate(me) {
  return Boolean(me?.viewAs) && me.viewAs.role !== 'admin';
}

/** The creation choices to offer: forced, or the two normal ones. Inside a folder there is no choice. */
export function createOptions(me, { inFolder = false } = {}) {
  if (inFolder) return { forced: null, options: [], inFolder: true, reason: CREATE_IN_FOLDER };
  if (isForcedCreate(me)) return { forced: CREATE_FORCED, options: [], inFolder: false, reason: CREATE_FORCED_REASON };
  return { forced: null, options: CREATE_CHOICES, inFolder: false, reason: '' };
}

// ---- Move picker warnings -------------------------------------------------------------------------------------------

/**
 * The warnings of a move, from the item and the destination folder as the server sent them. Returns strings; the
 * picker shows them whenever somebody may keep or gain access. Nothing is named: a mover needs only edit on the
 * folder, and its grants are shown at full.
 */
export function moveWarnings(item, destination, accessMode) {
  if (!item) return [];
  const warnings = [];
  const itemOpen = item.everyone_access ?? null;
  const destOpen = destination?.everyone_access ?? null;
  if (accessMode === 'keep' && itemOpen !== null) warnings.push('Everyone will still be able to open this');
  if (destination && itemOpen !== 'full') {
    warnings.push('The owner of this folder and people with access to it will get access to this');
    if (destOpen !== null && itemOpen === null) warnings.push('Everyone will be able to open this');
  }
  return warnings;
}

// ---- Shared with me --------------------------------------------------------------------------------------------------

function isSharedWithMe(row) {
  return row?.shared_with_me === true;
}

function flattenFolders(tree) {
  return tree.flatMap((folder) => [folder, ...flattenFolders(folder.children || [])]);
}

/** Entries for "Shared with me": { kind, id, name, level }. A shared folder is one entry. */
export function sharedEntries({ folders, dashboards, reports }) {
  const out = [];
  for (const folder of flattenFolders(folders || [])) {
    if (isSharedWithMe(folder)) out.push({ kind: 'folder', id: folder.id, name: folder.name, level: folder.access ?? null });
  }
  for (const [kind, rows] of [['dashboard', dashboards], ['report', reports]]) {
    for (const row of rows || []) {
      if (isSharedWithMe(row)) out.push({ kind, id: row.id, name: row.name, level: row.access ?? null });
    }
  }
  return out;
}

export function kindLabel(kind) {
  return { folder: 'Folder', dashboard: 'Dashboard', report: 'Report' }[kind] || kind;
}

export function levelLabel(level) {
  return level ? LEVEL_LABELS[level] || level : '';
}

/** The forced level is only for a non-admin context, never an implicit fallback for a missing choice. */
export function creationChoice(me, choice) {
  return isForcedCreate(me) ? 'full' : choice === 'view' ? 'view' : 'private';
}
