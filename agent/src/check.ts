import { requestModel, type Usage } from './model.js';
import { toolResult } from './untrusted.js';
import type { ModelClient } from './provider.js';
import { listViews, listViewsTool } from './views.js';

// This diagnostic has one deterministic tool step and one billable request.
// Run the empty-input tool locally before inference so the model cannot
// choose a different tool, ask for rows or trigger more calls.
export async function check(client: ModelClient, cubeToken: string, signal: AbortSignal, record: (usage: Usage) => void) {
  const catalogue = await listViews('http://cube:4000', cubeToken, signal);
  const content = await requestModel(client, 'check', {
    tools: [listViewsTool],
    system: 'Return plain text only.',
    messages: [
      { role: 'user', content: 'Suggest one short question about a visible measure. Do not answer it. If none is visible, say so.' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_catalogue', name: listViewsTool.name, input: {} }] },
      { role: 'user', content: [toolResult('toolu_catalogue', catalogue)] },
    ],
  }, signal, record);
  if (content.some(part => !['text', 'thinking', 'redacted_thinking'].includes(part.type))) {
    throw new Error('Incomplete model response');
  }
  const answer = content.map(part => part.type === 'text' ? part.text : '').join('').trim();
  if (!answer || Buffer.byteLength(answer) > 16384) throw new Error('Invalid answer');
  return answer;
}
