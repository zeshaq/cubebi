import type { BetaContentBlock, BetaMessageParam, BetaTool } from '@anthropic-ai/sdk/resources/beta/messages';
import type { Usage } from './model.js';

export const openAIModel = 'gpt-5.4-mini-2026-03-17';
type Request = {
  instructions: string;
  messages: BetaMessageParam[];
  tools: BetaTool[];
  maxOutputTokens: number;
};

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value);
}

// Rebuild each item from the fields needed for stateless replay. In particular,
// signatures, provider metadata and private thinking never cross providers.
function inputOf(messages: BetaMessageParam[]) {
  const input: Record<string, string>[] = [];
  for (const { role, content } of messages) {
    if (role !== 'user' && role !== 'assistant') throw new Error('Invalid message role');
    if (typeof content === 'string') {
      input.push({ role, content });
      continue;
    }
    for (const block of content) {
      if (block.type === 'text' && typeof block.text === 'string') {
        input.push({ role, content: block.text });
      } else if (role === 'assistant' && block.type === 'tool_use' && identifier(block.id) &&
          identifier(block.name) && object(block.input)) {
        input.push({ type:'function_call', call_id:block.id, name:block.name, arguments:JSON.stringify(block.input) });
      } else if (role === 'user' && block.type === 'tool_result' && identifier(block.tool_use_id) &&
          typeof block.content === 'string') {
        input.push({ type:'function_call_output', call_id:block.tool_use_id, output:block.content });
      } else if (role !== 'assistant' || !['thinking', 'redacted_thinking', 'fallback'].includes(block.type)) {
        throw new Error('Invalid message block');
      }
    }
  }
  return input;
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function attemptOf(usage: unknown): Usage['attempts'][number] {
  if (!object(usage)) throw new Error('Invalid model usage');
  const { input_tokens: input, output_tokens: output, input_tokens_details: reads,
    output_tokens_details: generated, total_tokens: total } = usage;
  const cached = reads === undefined ? 0 : object(reads) && reads.cached_tokens;
  const reasoning = generated === undefined ? 0 : object(generated) && generated.reasoning_tokens;
  if (!count(input) || !count(output) || !count(cached) || cached > input ||
      !count(reasoning) || reasoning > output || (total !== undefined && (!count(total) || total !== input + output))) {
    throw new Error('Invalid model usage');
  }
  // Responses counts cache hits in input and reasoning in output. CubeBI
  // prices cache hits separately and prices all output at the same rate.
  return {
    model:openAIModel, inputTokens:input - cached, outputTokens:output,
    cacheReadTokens:cached, cacheWriteTokens:0, hourWriteTokens:0,
  };
}

export class OpenAIToolError extends Error {
  readonly code: 'invalid_tool' | 'max_tools';
  constructor(code: 'invalid_tool' | 'max_tools') {
    super('Invalid model tool request');
    this.code = code;
  }
}

function argumentsOf(value: unknown) {
  if (typeof value === 'string') {
    try {
      const input: unknown = JSON.parse(value);
      if (object(input)) return input;
    } catch {
      // A parse error can include part of the arguments.
    }
  }
  throw new OpenAIToolError('invalid_tool');
}

function contentOf(output: unknown, tools: BetaTool[]): BetaContentBlock[] | 'refusal' {
  if (!Array.isArray(output) || !output.length) throw new Error('Invalid model output');
  const content: BetaContentBlock[] = [];
  const ids = new Set<string>();
  for (const item of output) {
    if (!object(item) || (item.status !== undefined && item.status !== 'completed')) {
      throw new Error('Incomplete model output');
    }
    // Reasoning items are provider state. Never display, persist or replay them.
    if (item.type === 'reasoning') continue;
    if (item.type === 'function_call') {
      const { call_id: id, name } = item;
      if (!identifier(id) || ids.has(id) || !identifier(name) || !tools.some(tool => tool.name === name)) {
        throw new OpenAIToolError('invalid_tool');
      }
      ids.add(id);
      if (ids.size > 4) throw new OpenAIToolError('max_tools');
      const call = { type:'tool_use' as const, id, name, input:argumentsOf(item.arguments), caller:{ type:'direct' as const } };
      content.push(call);
    } else if (item.type === 'message' && item.role === 'assistant' && Array.isArray(item.content) && item.content.length) {
      for (const part of item.content) {
        if (object(part) && part.type === 'refusal') return 'refusal';
        if (!object(part) || part.type !== 'output_text' || typeof part.text !== 'string' || !part.text.trim()) {
          throw new Error('Invalid model text');
        }
        content.push({ type:'text', text:part.text, citations:null });
      }
    } else {
      throw new Error('Unsupported model output');
    }
  }
  if (content.length === 0) throw new Error('Missing model output');
  return content;
}

export function openAIResponses(apiKey: string, send: typeof fetch) {
  return async (request: Request, signal: AbortSignal, record: (usage: Usage) => void) => {
    const start = performance.now();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(40_000)]);
    let result: unknown;
    try {
      deadline.throwIfAborted();
      const tools = request.tools.map(({ name, description, input_schema }) => ({
        type:'function', name, description, parameters:input_schema, strict:false,
      }));
      const response = await send('https://api.openai.com/v1/responses', {
        method:'POST', redirect:'error', signal:deadline,
        headers:{ authorization:'Bearer ' + apiKey, 'content-type':'application/json' },
        body:JSON.stringify({
          model:openAIModel, store:false, reasoning:{ effort:tools.length ? 'low' : 'none' }, service_tier:'default',
          max_output_tokens:request.maxOutputTokens, instructions:request.instructions,
          input:inputOf(request.messages), ...(tools.length ? { tools } : {}),
        }),
      });
      if (!response.ok || response.redirected) throw new Error('Model request failed');
      result = await response.json();
      deadline.throwIfAborted();
    } catch {
      // Neither fetch failures nor JSON syntax errors are safe to forward.
      throw new Error(deadline.aborted ? 'Model request aborted' : 'Model request failed');
    }
    if (!object(result) || result.model !== openAIModel ||
        (result.object !== undefined && result.object !== 'response') ||
        (result.service_tier !== undefined && result.service_tier !== 'default')) {
      throw new Error('Unexpected model response');
    }
    const attempt = attemptOf(result.usage);
    let stopReason = 'unknown';
    try {
      if (result.status === 'incomplete' && object(result.incomplete_details)) {
        if (result.incomplete_details.reason === 'max_output_tokens') {
          stopReason = 'max_tokens';
          throw new Error('Incomplete model response: truncated');
        }
        if (result.incomplete_details.reason === 'content_filter') {
          stopReason = 'refusal';
          throw new Error('Incomplete model response: refused');
        }
      }
      if (result.status !== 'completed' || result.error != null || result.incomplete_details != null ||
          result.stop_reason != null || result.finish_reason != null) {
        throw new Error('Incomplete model response');
      }
      const content = contentOf(result.output, request.tools);
      if (content === 'refusal') {
        stopReason = 'refusal';
        throw new Error('Incomplete model response: refused');
      }
      stopReason = content.some(block => block.type === 'tool_use') ? 'tool_use' : 'end_turn';
      return content;
    } finally {
      record({ durationMs:Math.round(performance.now() - start), stopReason, attempts:[attempt] });
    }
  };
}
