// The rules of Home (pages/Home.jsx, plan 1.6 package 2, ADR 0040) that need no page: where a folder stands in the tree of
// GET /api/folders, what may be chosen as a new place, and the bodies the page sends. Plain JavaScript, so that
// tests/web/folders.test.mjs loads this file by itself. Nothing here decides what a role or a person may do: the server does.

import { createBody } from './sharing/contentAccess.js';

/** The choice in the picker that stands for Home: no folder. */
export const HOME = 'home';

/** Every folder of the tree in the tree's order, each { folder, path }: path is the folders from the root down to it. */
export function allFolders(tree, above = []) {
  return tree.flatMap((folder) => {
    const path = [...above, folder];
    return [{ folder, path }, ...allFolders(folder.children, path)];
  });
}

/** The folders from the root down to folder `id` (a number or an address's text), itself last; null when it is not in the tree. */
export function pathTo(tree, id) {
  return allFolders(tree).find(({ folder }) => String(folder.id) === String(id))?.path || null;
}

/**
 * The rows of a list (reports, dashboards) that are in folder `id`; null for Home, which holds what is in no folder and what is in
 * a folder that is not in the `tree` (one the person may not view: the server sends its id and leaves the folder out). Without
 * a tree (it is being read, or could not be) Home holds what is in no folder.
 */
export function inFolder(rows, id, tree = null) {
  if (id !== null || !tree) return rows.filter((row) => (row.folder_id ?? null) === id);
  const known = new Set(allFolders(tree).map(({ folder }) => folder.id));
  return rows.filter((row) => !known.has(row.folder_id ?? null));
}

/** A folder's place in words: "Sales / Europe". */
export const pathText = (path) => path.map((f) => f.name).join(' / ');

/**
 * The places a thing may be moved to, Home first: [{ value, label }]. For a folder (`moving`, its id) without itself and
 * everything inside it, which the server refuses too. The caller's predicate selects eligible folders. Folders whose whole path
 * reads the same get their id added.
 */
export function destinations(tree, home, moving = null, allowed = () => true) {
  const open = allFolders(tree).filter(({ folder, path }) => allowed(folder) && !path.some((f) => f.id === moving));
  const texts = open.map(({ path }) => pathText(path));
  const twice = (text) => text === home || texts.filter((other) => other === text).length > 1;
  return [
    { value: HOME, label: home },
    ...open.map(({ folder }, i) => ({ value: String(folder.id), label: twice(texts[i]) ? `${texts[i]} (${folder.id})` : texts[i] })),
  ];
}

/** Where a thing is now, as the picker's value. A folder's place is its parent, a report's or dashboard's its folder. */
export function placeOf(kind, thing) {
  const id = kind === 'folder' ? thing.parent_id : thing.folder_id;
  return id === null || id === undefined ? HOME : String(id);
}

const idOf = (value) => (value === HOME ? null : Number(value));
const PATHS = { folder: '/api/folders', dashboard: '/api/dashboards', report: '/api/reports' };

/**
 * The one request of an action of the page, { method, path, body }; null when it would change nothing. A move sends the destination
 * and optionally adopts its access: the server then leaves the rest of the report or dashboard as it is stored now, whatever this page read.
 */
export function requestFor({ act, kind, thing, folderId, name, place, accessChoice, accessMode, workbook }) {
  if (act === 'create') return { method: 'POST', path: PATHS.folder, body: createBody({ name: name.trim(), parent_id: folderId, ...(workbook ? { workbook: true } : {}) }, accessChoice) };
  const path = `${PATHS[kind]}/${thing.id}`;
  if (act === 'rename') return name.trim() === thing.name ? null : { method: 'PUT', path, body: { name: name.trim() } };
  if (act === 'delete') return { method: 'DELETE', path };
  if (act !== 'move') throw new TypeError(`Unknown action ${act}`);
  const adopt = accessMode === 'folder' && place !== HOME;
  if (place === placeOf(kind, thing) && !adopt) return null;
  return {
    method: 'PUT', path,
    body: { [kind === 'folder' ? 'parent_id' : 'folder_id']: idOf(place), ...(adopt ? { access: 'folder' } : {}) },
  };
}

/**
 * What a failed action says. The server's own sentence, also for a conflict (too deep, or into its own branch); a folder that
 * is not empty says in addition what to do, and an id that is gone is said in this page's words.
 */
export function failure(act, { status, message }, texts) {
  if (status === 409 && act === 'delete') return `${message}. ${texts.emptyFirst}`;
  if (status !== 404) return message;
  if (message !== 'Referenced item not found') return texts.gone;
  return act === 'create' ? texts.folderGone : texts.placeGone;
}
