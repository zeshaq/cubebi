// A stand-in for the audit log's after-the-fact writer (src/audit.ts, AuditLog.after): it builds each record with the
// real auditRecord(), so a record the writer would refuse fails the test (as an unhandled rejection), and keeps it.
import type pg from 'pg';
import { auditRecord, type AuditInput, type AuditLog, type AuditRecord } from '../../src/audit.js';

export class RecordingAudit implements Pick<AuditLog, 'after'> {
  records: AuditRecord[] = [];

  // async, so that a refused record is a rejection, as a failed write of the real one never is (it would be logged).
  // eslint-disable-next-line @typescript-eslint/require-await
  async after(input: AuditInput): Promise<void> {
    this.records.push(auditRecord(input));
  }

  /** The records in a short form: "action sub name object detail". */
  short(): string[] {
    return this.records.map(
      (r) => `${r.action} ${r.actorSub} ${r.actorName} ${r.objectId ?? '-'} ${JSON.stringify(r.detail)}`,
    );
  }
}

/** A pool whose every query fails with a database error (its message names a made-up address that must not be logged). */
export function failingPool(): pg.Pool {
  const fail = (): Promise<never> =>
    Promise.reject(Object.assign(new Error('made-up failure postgres://bi_app:made-up@db/bi_app'), { code: '57P01' }));
  return { query: fail, connect: fail } as unknown as pg.Pool;
}
