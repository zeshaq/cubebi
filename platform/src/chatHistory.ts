import type pg from 'pg';
import { compactHistory } from './chatContext.js';

type TextRow = { kind: 'user' | 'assistant'; text: string };

// Count text messages only. Load a bounded set of recent candidates even
// when a thread has years of messages. Never replay previous tool output.
export async function readChatHistory(pool: pg.Pool, id: string, owner: string, access: string) {
  const { rows } = await pool.query<TextRow & { total: string }>(
    `
 SELECT m.kind,m.payload->>'text' AS text,
   (SELECT count(*) FROM chat_messages c WHERE c.thread_id=$1 AND c.kind IN ('user','assistant')) AS total
 FROM chat_messages m JOIN chat_threads t ON t.id=m.thread_id
 WHERE t.id=$1 AND t.owner_sub=$2 AND (t.access_context IS NULL OR t.access_context=$3::jsonb)
   AND m.kind IN ('user','assistant')
 ORDER BY m.id DESC LIMIT 64`,
    [id, owner, access],
  );
  const total = Number(rows[0]?.total ?? 0);
  const compact = compactHistory(rows, total);
  const added: TextRow[] = [];
  return {
    messages: compact.messages,
    remember(kind: TextRow['kind'], text: string) {
      added.unshift({ kind, text });
    },
    meter() {
      const { usedBytes, maxBytes, omitted } = added.length
        ? compactHistory([...added, ...rows].slice(0, 64), total + added.length)
        : compact;
      return { usedBytes, maxBytes, omitted };
    },
  };
}
