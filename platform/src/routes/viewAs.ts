// /api/admin/view-as (plan 1.4 package 8, task 1.4.6, ADR 0036): an admin starts and stops a view-as context for the
// session of the request. Both entries of the permission table need the permission admin and are decided with the
// session's real role (src/permissions.ts, realRole), never a context's; the CSRF check of src/app.ts applies to both.
//
//   POST   /api/admin/view-as   the context as JSON (src/viewAs.ts, parseViewAs): 201 with the stored context; 400 for
//                               any other body (nothing stored); 409 when the session holds one already
//   DELETE /api/admin/view-as   204; 409 when the session holds none
//
// Each change is one conditional statement on the caller's own row (src/sessionStore.ts, viewAsStart and viewAsStop), in
// one transaction with its audit record (view-as.start with the context, view-as.stop with the reason stopped), the way a
// content change is written (ADR 0032, rule 3): when the record cannot be written the transaction is rolled back, the
// answer is 500 and the row is as it was, so there is no context without its start record and no stop by the admin
// without its stop record. Two starts at once give one 201 and one 409. A row that went meanwhile (a sign-out, the
// purge) is answered as a request without a session: 401.
import type { Express } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import { inTransaction } from '../db.js';
import { HttpError, wrap } from '../errors.js';
import { PATHS } from '../permissions.js';
import { NOT_SIGNED_IN, sessionOf } from '../session.js';
import { startViewAs, stopViewAs, viewAsHeld } from '../sessionStore.js';
import { parseViewAs, type ViewAsContext } from '../viewAs.js';

/** The answer to a body that is not a context of the fixed form (it names no value). */
export const VIEW_AS_REFUSAL = 'Not a view-as context: role, groups and country of the fixed form';
/** The answers to a start while a context is held, and to a stop without one. */
export const VIEW_AS_HELD = { error: 'A view-as context is already active; stop it first' } as const;
export const VIEW_AS_NONE = { error: 'No view-as context is active' } as const;

/** What a start or a stop did: changed, refused by the row's state (409), or no row in use (401). */
type Outcome = 'changed' | 'conflict' | 'gone';

export function registerViewAs(app: Express, pool: Pick<pg.Pool, 'connect'>, issuer: string): void {
  app.post(
    PATHS.viewAs,
    wrap(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const context: ViewAsContext | null = parseViewAs(req.body);
      if (!context) throw new HttpError(400, VIEW_AS_REFUSAL);
      const session = sessionOf(res);
      if (!session) {
        res.status(401).json(NOT_SIGNED_IN);
        return;
      }
      const actor = actorOf(res);
      const outcome = await inTransaction<Outcome>(pool, async (db) => {
        if (await startViewAs(db, session.idHash, context, issuer)) {
          await writeRecord(db, {
            actor,
            action: 'view-as.start',
            detail: { role: context.role, groups: context.groups, country: context.country },
          });
          return 'changed';
        }
        return (await viewAsHeld(db, session.idHash, issuer)) === null ? 'gone' : 'conflict';
      });
      if (outcome === 'changed') res.status(201).json(context);
      else if (outcome === 'conflict') res.status(409).json(VIEW_AS_HELD);
      else res.status(401).json(NOT_SIGNED_IN);
    }),
  );

  app.delete(
    PATHS.viewAs,
    wrap(async (_req, res) => {
      res.set('Cache-Control', 'no-store');
      const session = sessionOf(res);
      if (!session) {
        res.status(401).json(NOT_SIGNED_IN);
        return;
      }
      const actor = actorOf(res);
      const outcome = await inTransaction<Outcome>(pool, async (db) => {
        if (await stopViewAs(db, session.idHash, issuer)) {
          await writeRecord(db, { actor, action: 'view-as.stop', detail: { reason: 'stopped' } });
          return 'changed';
        }
        return (await viewAsHeld(db, session.idHash, issuer)) === null ? 'gone' : 'conflict';
      });
      if (outcome === 'changed') res.status(204).end();
      else if (outcome === 'conflict') res.status(409).json(VIEW_AS_NONE);
      else res.status(401).json(NOT_SIGNED_IN);
    }),
  );
}
