const isRecord = value => typeof value === 'object' && value !== null && !Array.isArray(value);

export function historyCards(messages) {
  if (!Array.isArray(messages)) return [];
  const names = new Map();
  const cards = [];
  let lastResult = null;
  for (const message of messages) {
    if (!isRecord(message) || !isRecord(message.payload)) continue;
    const { kind, payload } = message;
    if (kind === 'user' || kind === 'assistant') {
      if (kind === 'user') lastResult = null;
      if (typeof payload.text === 'string') {
        const card = { kind, text: payload.text };
        if (kind === 'assistant' && message.id) {
          card.messageId = message.id;
          if (message.feedback) card.feedback = message.feedback;
        }
        cards.push(card);
      }
    } else if (kind === 'tool_call') {
      if (typeof payload.callId === 'string' && typeof payload.name === 'string') names.set(payload.callId, payload.name);
      if (typeof payload.name === 'string') cards.push({ kind: 'tool', name: payload.name });
    } else if (kind === 'tool_result') {
      const name = names.get(payload.callId);
      if (name === 'query') lastResult = null;
      if (payload.isError || typeof payload.result?.error === 'string') {
        cards.push({ kind: 'failure', text: 'Tool failed: ' + (name || 'unknown') });
        continue;
      }
      if (!isRecord(payload.result)) continue;
      const result = payload.result;
      if (name === 'to_chart' || (!name && 'query' in result && typeof result.chartType === 'string')) {
        if (typeof result.chartType !== 'string') continue;
        if (lastResult) lastResult.chartType = result.chartType;
      } else if (name === 'query' || (!name && Array.isArray(result.rows))) {
        if (!Array.isArray(result.rows)) continue;
        const card = { kind: 'result', rows: result.rows, truncated: result.truncated === true, chartType: null };
        cards.push(card);
        lastResult = card;
      }
    }
  }
  return cards;
}
