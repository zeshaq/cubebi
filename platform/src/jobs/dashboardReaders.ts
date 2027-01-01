import type pg from 'pg';
import { ACTOR_NAME_MAX } from '../audit.js';
import { HttpError } from '../errors.js';
import { PEOPLE_SQL, type Person } from '../routes/people.js';
import { onlyKeys, type Body } from '../validate.js';

const subject = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function validReaderIds(value: unknown, owner: string): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= 19 &&
    new Set(value).size === value.length &&
    value.every((sub: unknown) => typeof sub === 'string' && sub !== owner && subject.test(sub))
  );
}

export async function displayReaders(
  db: pg.PoolClient,
  owner: string,
  ids: string[],
  canName: boolean,
): Promise<{ readers: { sub: string; username: string | null }[] }> {
  if (!canName) return { readers: [] };
  const readers = ids.filter((sub) => sub !== owner && subject.test(sub));
  if (!readers.length) return { readers: [] };
  const { rows } = await db.query<Person>(PEOPLE_SQL.names, [readers]);
  const names = new Map(rows.map(({ sub, username }) => [sub, username]));
  return { readers: readers.map((sub) => ({ sub, username: names.get(sub) ?? null })) };
}

// Validate the entire list before looking up any names. The owner already occupies one place.
function parseReaders(value: unknown, owner: string): Person[] {
  if (!Array.isArray(value) || value.length > 19) throw new HttpError(400, 'Invalid dashboard readers');
  const subjects = new Set([owner]);
  const names = new Set<string>();
  return Array.from(value, (item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new HttpError(400, 'Invalid dashboard reader');
    const reader = item as Body;
    onlyKeys(reader, ['sub', 'username']);
    const { sub, username } = reader;
    if (
      typeof sub !== 'string' ||
      !subject.test(sub) ||
      subjects.has(sub) ||
      typeof username !== 'string' ||
      !username.trim() ||
      username.includes('\0') ||
      Array.from(username).length > ACTOR_NAME_MAX ||
      names.has(username)
    )
      throw new HttpError(400, 'Invalid dashboard reader');
    subjects.add(sub);
    names.add(username);
    return { sub, username };
  });
}

export async function approveReaders(
  db: pg.PoolClient,
  owner: string,
  canName: boolean,
  previous: { id: number; readers: string[] } | undefined,
  method: 'PUT' | 'POST',
  body: Body,
): Promise<string[]> {
  onlyKeys(
    body,
    method === 'PUT'
      ? ['form', 'updatedAt', 'view', 'email', 'summary', 'summaryId', 'file', 'fileId', 'readers', 'readerId']
      : ['summaryId', 'fileId', 'readerId'],
  );
  if (Object.hasOwn(body, 'email') && typeof body.email !== 'boolean')
    throw new HttpError(400, 'Invalid reminder setting');

  const supplied = Object.hasOwn(body, 'readers');
  // A stale dialog must neither send to nor silently drop an approved list.
  if (
    previous?.readers.length
      ? !Number.isInteger(body.readerId) ||
        body.readerId !== previous.id ||
        previous.id < 1 ||
        (method === 'PUT' && !supplied)
      : Object.hasOwn(body, 'readerId')
  )
    throw new HttpError(409, 'Refresh and review the current dashboard readers');

  const readers = supplied ? parseReaders(body.readers, owner) : [];
  const ids = method === 'POST' ? (previous?.readers ?? []) : readers.map(({ sub }) => sub);
  if (ids.length && !canName) throw new HttpError(403, 'Cannot name dashboard readers');
  for (const { sub, username } of readers) {
    const { rows } = await db.query<Person>(PEOPLE_SQL.lookup, [username]);
    if (rows[0]?.sub !== sub || rows[0].username !== username) throw new HttpError(400, 'Invalid dashboard reader');
  }
  return ids;
}
