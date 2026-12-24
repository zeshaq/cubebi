import type pg from 'pg';

type ChatMessage =
  | { kind: 'user' | 'assistant'; payload: { text: string } }
  | { kind: 'tool_call'; payload: { callId: string; name: string; input: Record<string, unknown> } }
  | { kind: 'tool_result'; payload: { callId: string; result: unknown; isError: boolean } };

// Lock the owner's thread before assigning a message id so concurrent appends
// cannot publish a later id before an earlier one. No match means no insert.
export async function appendMessage(
  pool: Pick<pg.Pool, 'query'>,
  owner: string,
  threadId: string,
  message: ChatMessage,
) {
  const result = await pool.query<ChatMessage & { id: string; created_at: Date }>(
    `WITH owned AS (
       UPDATE chat_threads SET updated_at = clock_timestamp()
       WHERE owner_sub = $1 AND id = $2 RETURNING id
     )
     INSERT INTO chat_messages(thread_id, kind, payload)
     SELECT id, $3, $4::jsonb FROM owned
     RETURNING id::text, kind, payload, created_at`,
    [owner, threadId, message.kind, JSON.stringify(message.payload)],
  );
  return result.rows[0] ?? null;
}
