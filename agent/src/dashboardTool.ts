import type { Tool } from '@anthropic-ai/sdk/resources/messages';

export const dashboardTool = {
  name: 'propose_dashboard_change' as const,
  description: 'Only when asked to change a shared dashboard view, propose one temporary change for explicit approval. Never claim it was applied. Set target to the exact filter or time-grain control label (default Group by), or the tile title / cube.dimension for a cross-filter. Use one plain value with no operator. Use Date range for a named period.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['filter', 'time-grain', 'cross-filter'] },
      target: { type: 'string' },
      value: { type: 'string' },
    },
    required: ['action', 'target', 'value'],
    additionalProperties: false,
  },
} satisfies Tool;

const actions = new Set(['filter', 'time-grain', 'cross-filter']);
const maxLength = 120;

type Proposal = { proposal: { action: string; target: string; value: string } } | { error: string };

function field(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Array.from(value).length <= maxLength &&
    value.trim().length > 0 && !/[\p{Cc}\p{Cs}\p{Cf}]/u.test(value);
}

export function proposeDashboardChange(input: unknown): Proposal {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { error: 'Supply only action, target and value.' };
  }
  const keys = Object.keys(input);
  if (keys.length !== 3 || !['action', 'target', 'value'].every(key => Object.hasOwn(input, key))) {
    return { error: 'Supply only action, target and value.' };
  }
  const { action, target, value } = input as Record<string, unknown>;
  if (typeof action !== 'string' || !actions.has(action) || !field(target) || !field(value)) {
    return { error: 'Supply a valid action and printable target and value of at most 120 characters.' };
  }
  return { proposal: { action, target, value } };
}
