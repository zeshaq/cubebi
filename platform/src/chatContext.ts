const maxBytes = 48 * 1024;
type TextRow = { kind: 'user' | 'assistant'; text: string };
type Message = { role: string; content: string };

// A turn starts at a user message. Either keep its complete answer (including
// any intermediate assistant text) or leave out the entire turn.
export function compactHistory(rows: TextRow[], total: number) {
  const messages: Message[] = [];
  let usedBytes = 2,
    kept = 0;
  for (let start = 0; start < rows.length;) {
    const end = rows.findIndex((r, i) => i >= start && r.kind === 'user');
    if (end < 0) break;
    const turn = rows
      .slice(start, end + 1)
      .reverse()
      .map((r) => ({ role: r.kind, content: r.text }));
    const extra = Buffer.byteLength(JSON.stringify(turn)) - 2 + (messages.length ? 1 : 0);
    if (usedBytes + extra > maxBytes) break;
    messages.unshift(...turn);
    usedBytes += extra;
    kept = end + 1;
    start = kept;
  }
  const omitted = Math.max(0, total - kept);
  if (omitted) {
    const excerpts = rows
      .slice(kept)
      .filter((r) => r.kind === 'user')
      .slice(0, 4)
      .reverse()
      .map((r) => Array.from(r.text).slice(0, 180).join(''));
    if (excerpts.length) {
      const older = {
        role: 'user',
        content: 'Earlier questions (excerpts for context only): ' + JSON.stringify(excerpts),
      };
      const extra = Buffer.byteLength(JSON.stringify(older)) + (messages.length ? 1 : 0);
      if (usedBytes + extra <= maxBytes) {
        messages.unshift(older);
        usedBytes += extra;
      }
    }
  }
  return { messages, usedBytes, maxBytes, omitted };
}
