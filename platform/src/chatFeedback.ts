import type pg from 'pg';
import { onlyKeys, requireLabel, type Body } from './validate.js';
import { HttpError } from './errors.js';

export async function saveFeedback(
  pool: pg.Pool,
  owner: string,
  threadId: string,
  messageId: string,
  context: string,
  body: unknown,
): Promise<void> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Invalid feedback');
  const fields = body as Body;
  onlyKeys(fields, ['vote', 'reason']);
  const { vote } = fields;
  if (vote !== 'up' && vote !== 'down') throw new HttpError(400, 'Invalid vote');
  const trimmed = requireLabel(fields, 'reason', 500);
  if (/[\uD800-\uDFFF]/u.test(trimmed)) throw new HttpError(400, 'Invalid reason');
  const { rowCount } = await pool.query(
    `INSERT INTO chat_feedback(message_id, vote, reason)
     SELECT m.id, $5, $6
     FROM chat_messages m
     JOIN chat_threads t ON t.id = m.thread_id
     WHERE m.id = $3 AND m.thread_id = $2 AND m.kind = 'assistant'
       AND t.owner_sub = $1 AND t.access_context=$4::jsonb
     FOR KEY SHARE OF t
     ON CONFLICT (message_id) DO UPDATE SET vote=EXCLUDED.vote, reason=EXCLUDED.reason, updated_at=now()`,
    [owner, threadId, messageId, context, vote, trimmed],
  );
  if (!rowCount) throw new HttpError(404, 'Message not found');
}
