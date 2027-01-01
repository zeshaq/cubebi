// Script one fixed question. The second turn can only answer from the
// preceding tool result. It has no identity information or expected totals.
export const question = 'What are my revenue and cost by country?';
export const sql = 'SELECT country, MEASURE(revenue) AS revenue, MEASURE(cost) AS cost FROM sales GROUP BY 1';

function stream(block, delta, reason) {
  const event = (type, data = {}) => 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n';
  return new Response([
    event('message_start', { message: { role: 'assistant', content: [], usage: { input_tokens: 31, output_tokens: 0 } } }),
    event('content_block_start', { index: 0, content_block: block }),
    event('content_block_delta', { index: 0, delta }),
    event('content_block_stop', { index: 0 }),
    event('message_delta', { delta: { stop_reason: reason }, usage: { output_tokens: 12 } }),
    event('message_stop'),
  ].join(''), { headers: { 'content-type': 'text/event-stream' } });
}

function answer(text) {
  return stream({ type: 'text', text: '' }, { type: 'text_delta', text }, 'end_turn');
}

export async function play(_url, init) {
  const { messages, tools } = JSON.parse(init.body);
  const last = messages.at(-1);
  if (last?.role !== 'user') throw Error('Missing question or result');
  if (messages.length === 1 && last.content === question) {
    if (!tools.some(t => t.name === 'query')) return answer('Query tool unavailable.');
    return stream({ type: 'tool_use', name: 'query', id: 'cost-report', input: {} },
      { type: 'input_json_delta', partial_json: JSON.stringify({ sql }) }, 'tool_use');
  }
  const result = last.content?.[0];
  if (messages.length !== 3 || messages[0].content !== question || last.content.length !== 1 ||
      result?.type !== 'tool_result' || result.tool_use_id !== 'cost-report' || result.is_error) {
    throw Error('Expected the result of the approved query');
  }
  const { rows, truncated } = JSON.parse(result.content);
  if (!Array.isArray(rows) || truncated !== false || rows.length > 1) throw Error('Unexpected data scope');
  if (!rows.length) return answer('No visible countries.');
  const [{ country, revenue, cost }] = rows;
  if (typeof country !== 'string' || !(Number(revenue) > 0) || !(cost === null || Number(cost) > 0))
    throw Error('Unexpected sample result');
  return answer(`${country}: revenue ${revenue}, cost ${cost ?? 'hidden'}.`);
}
