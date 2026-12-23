// Administrator-only directory. All mutations remain in the Keycloak console.
import type { Express } from 'express';
import type { AuthLogSink } from '../authLog.js';
import type { Config } from '../config.js';
import { Directory, type DirectoryArea, type Page } from '../directory.js';
import { HttpError, wrap } from '../errors.js';
import { PATHS } from '../permissions.js';

const bad = () => new HttpError(400, 'Bad request');
function integer(value: unknown, fallback: number, min: number, max: number) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) throw bad();
  return Math.max(min, Math.min(max, Number(value)));
}
export function directoryPage(query: Readonly<Record<string, unknown>>, allowSearch: boolean): Page {
  const page: Page = { first: integer(query.first, 0, 0, 100000), limit: integer(query.limit, 50, 1, 100) };
  const q = query.q;
  if (allowSearch && q !== undefined && q !== '') {
    if (typeof q !== 'string' || q.includes('\0') || Array.from(q).length > 100) throw bad();
    const words = q.replace(/[*"]/g, '').split(/\s+/).filter(Boolean);
    if (!words.length) throw bad();
    page.search = words.map((word) => '*' + word + '*').join(' ');
  }
  return page;
}

export function registerDirectory(app: Express, config: Config, log: AuthLogSink, send?: typeof fetch) {
  const directory = new Directory(config, log, send);
  const route = (area: DirectoryArea) =>
    wrap(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const id = req.params.id;
      if (Array.isArray(id)) throw bad();
      const page = directoryPage(req.query, area === 'people' && id === undefined);
      res.json(await directory.read(area, id, page));
    });
  app.get(PATHS.adminPeople, route('people'));
  app.get(PATHS.adminPerson, route('people'));
  app.get(PATHS.adminGroups, route('groups'));
  app.get(PATHS.adminGroup, route('groups'));
}
