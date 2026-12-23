// The platform knows people from successful sign-ins alone (ADR 0041).
import type { Express } from 'express';
import type pg from 'pg';
import { ACTOR_NAME_MAX } from '../audit.js';
import { HttpError, wrap } from '../errors.js';
import { PATHS } from '../permissions.js';

export const PEOPLE_SQL = {
  // Choose the newest holder first. If they changed names, never fall back to an older holder.
  lookup: `WITH holder AS (
    SELECT actor_sub FROM public.audit_log WHERE action='sign-in' AND actor_name=$1
    ORDER BY at DESC, id DESC LIMIT 1
  )
  SELECT actor_sub AS sub, actor_name AS username FROM (
    SELECT actor_sub, actor_name FROM public.audit_log WHERE action='sign-in' AND actor_sub=(SELECT actor_sub FROM holder)
    ORDER BY at DESC, id DESC LIMIT 1
  ) latest WHERE actor_name=$1`,
  names: `SELECT DISTINCT ON (actor_sub) actor_sub AS sub, actor_name AS username FROM public.audit_log
    WHERE action='sign-in' AND actor_sub=ANY($1::text[]) ORDER BY actor_sub, at DESC, id DESC`,
};

export interface Person {
  sub: string;
  username: string;
}

export function registerPeople(app: Express, pool: pg.Pool): void {
  app.get(
    PATHS.people,
    wrap(async (req, res) => {
      const username = req.query.username;
      if (
        typeof username !== 'string' ||
        !username.trim() ||
        username.includes('\0') ||
        Array.from(username).length > ACTOR_NAME_MAX
      )
        throw new HttpError(400, 'A single username is required');
      const { rows } = await pool.query<Person>(PEOPLE_SQL.lookup, [username]);
      res.json(rows);
    }),
  );
}
