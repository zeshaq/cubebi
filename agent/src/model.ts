import { dataPolicy } from './untrusted.js';
import type Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage, BetaMessageParam, BetaStopReason, BetaTool } from '@anthropic-ai/sdk/resources/beta/messages';

export type Route = 'chat' | 'analysis' | 'check';
export const model = 'claude-opus-5-5';

export function settings(route: Route) {
  return {
    model,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default' as const,
    thinking: { type: 'adaptive' as const },
    output_config: { effort: route === 'analysis' ? 'high' as const : 'medium' as const },
    max_tokens: route === 'check' ? 4096 : 16000,
  };
}

const disposition = {
  end_turn: 'complete',
  tool_use: 'tools',
  max_tokens: 'truncated',
  stop_sequence: 'unexpected',
  pause_turn: 'unexpected',
  server_timeout: 'timeout',
  refusal: 'refused',
  compaction: 'unexpected',
  model_context_window_exceeded: 'context-full',
  schema_enforcement_failed: 'invalid-tool',
} as const satisfies Record<BetaStopReason, string>;

export function stopDisposition(reason: BetaStopReason | null) {
  return reason && Object.hasOwn(disposition, reason) ? disposition[reason] : 'unexpected';
}

export type Usage = {
  durationMs: number;
  stopReason: string;
  attempts: {
    model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number;
    cacheWriteTokens: number; hourWriteTokens: number;
  }[];
};

// With server-side fallback the top-level counters cover only the answering attempt.
export function usageOf(message: BetaMessage, durationMs: number): Usage {
  const { usage } = message;
  const attempts = usage.iterations?.length ? usage.iterations : [usage];
  return {
    durationMs,
    stopReason: message.stop_reason ?? 'unknown',
    attempts: attempts.map(item => ({
      model: ('model' in item && item.model) || model,
      inputTokens: item.input_tokens,
      outputTokens: item.output_tokens,
      cacheReadTokens: item.cache_read_input_tokens ?? 0,
      cacheWriteTokens: item.cache_creation_input_tokens ?? 0,
      hourWriteTokens: item.cache_creation?.ephemeral_1h_input_tokens ?? 0,
    })),
  };
}

type Prompt = { system: string; guidance?: string; messages: BetaMessageParam[]; tools: BetaTool[] };
type Delta = { type: 'text'; text: string } | { type: 'reset' };

export async function requestModel(client: Anthropic, route: Route, prompt: Prompt, signal: AbortSignal,
  record: (usage: Usage) => void, emit?: (event: Delta) => void) {
  signal.throwIfAborted();
  const start = performance.now();
  // The provider includes tools preceding this breakpoint. Catalogue text,
  // scope-dependent rules, selected workflows and history stay after it.
  const prefix = dataPolicy + ' ' + prompt.system;
  const system = route === 'chat' ? [
    { type:'text' as const, text:prefix, cache_control:{type:'ephemeral' as const} },
    ...(prompt.guidance ? [{type:'text' as const, text:prompt.guidance}] : []),
  ] : prefix;
  const params = { tools:prompt.tools, messages:prompt.messages, system, ...settings(route) };
  let result: BetaMessage;
  if (route === 'check') {
    result = await client.beta.messages.create({ ...params, tool_choice: { type: 'none' } }, { signal });
  } else {
    const stream = client.beta.messages.stream(params, { signal });
    try {
      for await (const event of stream) {
        if (event.type === 'content_block_start' && event.content_block.type === 'fallback') emit?.({ type: 'reset' });
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          emit?.({ type: 'text', text: event.delta.text });
        }
      }
      result = await stream.finalMessage();
    } catch (error) {
      stream.abort();
      emit?.({ type: 'reset' });
      throw error;
    }
  }
  record(usageOf(result, Math.round(performance.now() - start)));
  const outcome = stopDisposition(result.stop_reason);
  if (outcome !== 'complete' && !(outcome === 'tools' && route !== 'check')) {
    emit?.({ type: 'reset' });
    throw new Error('Incomplete model response: ' + outcome);
  }
  const last = result.content.findLastIndex(block => block.type === 'fallback');
  return result.content.slice(last + 1);
}
