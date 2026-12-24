import type pg from 'pg';
import { writeRecord, type actorOf } from './audit.js';
import { inTransaction } from './db.js';

export async function purgeThreads(pool: pg.Pool, days: number) {
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new Error('Invalid chat retention');
  // Recheck under a fresh snapshot after locking. A concurrent append may
  // have committed while the first query was finding candidates.
  const stale = `COALESCE((SELECT m.created_at FROM chat_messages m WHERE m.thread_id=t.id ORDER BY id DESC LIMIT 1),
      t.created_at) < now() - make_interval(days=>$1)`;
  return inTransaction(pool, async (db) => {
    const { rows } = await db.query<{ id: string }>(
      'SELECT t.id FROM chat_threads t WHERE ' + stale + ' FOR UPDATE OF t SKIP LOCKED',
      [days],
    );
    if (!rows.length) return 0;
    const deleted = await db.query('DELETE FROM chat_threads t WHERE t.id=ANY($2::uuid[]) AND ' + stale, [
      days,
      rows.map((t) => t.id),
    ]);
    return deleted.rowCount;
  });
}

export async function clearThreads(pool: pg.Pool, owner: string, actor: ReturnType<typeof actorOf>) {
  await inTransaction(pool, async (db) => {
    const removed = await db.query('DELETE FROM chat_threads WHERE owner_sub=$1', [owner]);
    await writeRecord(db, { actor, action: 'chat.delete-all', detail: { count: removed.rowCount ?? 0 } });
  });
}
