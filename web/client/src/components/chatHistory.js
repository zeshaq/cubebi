const isRecord = value => typeof value === 'object' && value !== null && !Array.isArray(value);

export function historyCards(messages) {
  if (!Array.isArray(messages)) return [];
  const calls = new Map();
  const resultsBySql = new Map();
  const cards = [];
  let lastResult = null;
  for (const message of messages) {
    if (!isRecord(message) || !isRecord(message.payload)) continue;
    const { kind, payload } = message;
    if (kind === 'user' || kind === 'assistant') {
      if (kind === 'user') {
        lastResult = null;
        calls.clear();
        resultsBySql.clear();
      }
      if (typeof payload.text === 'string') {
        const card = { kind, text: payload.text };
        if (kind === 'assistant' && message.id) {
          card.messageId = message.id;
          if (message.feedback) card.feedback = message.feedback;
        }
        cards.push(card);
      }
    } else if (kind === 'tool_call') {
      if (typeof payload.callId === 'string' && typeof payload.name === 'string') calls.set(payload.callId, payload);
      if (typeof payload.name === 'string') cards.push({ kind: 'tool', name: payload.name });
    } else if (kind === 'tool_result') {
      const call = calls.get(payload.callId);
      calls.delete(payload.callId);
      const name = call?.name;
      // The browser receives the input with the result. Replayed calls carry it on the call.
      const input = call?.input ?? payload.input;
      const sql = typeof input?.sql === 'string' && input.sql.trim() && input.sql.length <= 8192 ? input.sql : null;
      if (sql && (name === 'query' || (!name && Array.isArray(payload.result?.rows)))) resultsBySql.delete(sql);
      if (name === 'query') lastResult = null;
      if (payload.isError || typeof payload.result?.error === 'string') {
        cards.push({ kind: 'failure', text: 'Tool failed: ' + (name || 'unknown') });
        continue;
      }
      if (!isRecord(payload.result)) continue;
      const result = payload.result;
      if (name === 'to_chart' || (!name && 'query' in result && typeof result.chartType === 'string')) {
        if (typeof result.chartType !== 'string') continue;
        const card = sql ? resultsBySql.get(sql) : lastResult;
        if (!card || (card.sql && !sql)) continue;
        card.chartType = result.chartType;
        delete card.query;
        if (sql && isRecord(result.query) && ['line', 'bar', 'kpi', 'table'].includes(result.chartType)) {
          card.query = result.query;
        }
      } else if (name === 'query' || (!name && Array.isArray(result.rows))) {
        if (!Array.isArray(result.rows)) continue;
        const card = { kind: 'result', rows: result.rows, truncated: result.truncated === true, chartType: null };
        if (sql) {
          card.sql = sql;
          resultsBySql.set(sql, card);
        }
        cards.push(card);
        lastResult = card;
      }
    }
  }
  return cards;
}
