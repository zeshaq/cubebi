import { randomUUID } from 'node:crypto';
import type { parseUsage } from './modelUsage.js';

// Provide stable message IDs and a public state summary alongside the small
// events consumed by the browser. Never echo the provider's message history.
export class ChatFrames {
  private readonly run = randomUUID();
  private readonly models = new Set<string>();
  private readonly totals = { llmCalls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  private readonly order = new Map<string, number>();
  record(usage: ReturnType<typeof parseUsage>) {
    this.totals.llmCalls++;
    if (!usage) return;
    for (const attempt of usage.attempts) this.models.add(attempt.model);
    this.totals.inputTokens += usage.input;
    this.totals.outputTokens += usage.output;
    this.totals.cacheReadTokens += usage.read;
    this.totals.cacheWriteTokens += usage.write;
  }
  frame(data: Record<string, unknown>, call: number) {
    if (data.t === 'end') {
      const u = this.totals;
      return {
        ...data,
        id: '__usage__',
        usage: {
          ...u,
          models: [...this.models],
          totalTokens: u.inputTokens + u.outputTokens + u.cacheReadTokens + u.cacheWriteTokens,
        },
      };
    }
    if (data.t === 'beat')
      return { ...data, id: '__status__', type: 'status', status: call ? 'running' : 'initializing' };
    if (data.t === 'cutoff' || data.t === 'state') return data;
    const tool = data.t === 'tool' || data.t === 'result';
    const id = tool ? String(data.id) : this.run + '-' + call;
    if (!this.order.has(id)) this.order.set(id, this.order.size);
    return {
      ...data,
      id,
      sort: this.order.get(id),
      role: 'assistant',
      graphPath: [],
      thinking: '',
      content: data.text ?? '',
      isDelta: data.t === 'delta',
      isInProcess: data.t === 'delta' || data.t === 'tool',
      isStructuredResponse: tool,
      ...(tool
        ? {
            toolCall: { name: data.name, input: JSON.stringify(data.input ?? {}), result: JSON.stringify(data.result) },
          }
        : {}),
    };
  }
}
