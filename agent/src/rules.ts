import type { BetaMessageParam, BetaTool } from '@anthropic-ai/sdk/resources/beta/messages';
import type { Config } from './config.js';

type Rule = Config['rules'][number];
type Identity = { groups?: string[]; country?: string | null };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function texts(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 &&
    value.every(v => typeof v === 'string' && v.trim().length > 0);
}

function matches(condition: unknown, groups: Set<string>, country: string | null): boolean {
  if (!isObject(condition)) return false;
  const keys = Object.keys(condition);
  if (keys.length === 1 && keys[0] === 'group') {
    return typeof condition.group === 'string' && condition.group.trim().length > 0 && groups.has(condition.group);
  }
  if (keys.length === 1 && keys[0] === 'groups') {
    return texts(condition.groups) && condition.groups.some(g => groups.has(g));
  }
  if (keys.length === 2 && condition.user_attribute === 'country') {
    return texts(condition.values) && country !== null && condition.values.includes(country);
  }
  return false;
}

// Conditions choose prompt text only. Cube still enforces data access.
export function applicableItems(items: Rule[], identity: Identity) {
  const groups = new Set(texts(identity.groups) ? identity.groups : []);
  const country = typeof identity.country === 'string' ? identity.country : null;
  return items.filter(({ header: { conditions } }) => conditions === undefined ||
    (Array.isArray(conditions) && conditions.every(condition => matches(condition, groups, country))));
}

export function selectRules(config: Pick<Config, 'rules'>, identity: Identity) {
  const applicable = applicableItems(config.rules, identity);
  const always = applicable.filter(rule => rule.header.type === 'always');
  const requested = applicable.filter(rule => rule.header.type === 'agent_requested');
  return { always, requested };
}

// Build the schema per turn from the same visible rules used by readRule.
export function guidanceTool(selected: Rule[]) {
  return {
    name: 'read_guidance',
    description: 'Load a rule only if its description is relevant. Set kind to "rule" and copy the exact name from an "Available rule <name>: <description>" entry in the system prompt. Never guess names or use the description as the name. Skip this tool if no entry matches.',
    strict: true,
    input_schema: {
      type: 'object', properties: { kind: { type: 'string', enum: ['rule'] }, name: { type: 'string', enum: selected.map(rule => rule.name) } },
      required: ['kind', 'name'], additionalProperties: false,
    },
  } satisfies BetaTool;
}

export function readRule(selected: Rule[], input: unknown) {
  if (!isObject(input) || Object.keys(input).length !== 2 || !Object.hasOwn(input, 'kind') ||
      !Object.hasOwn(input, 'name') || input.kind !== 'rule' || typeof input.name !== 'string') return;
  return selected.find(rule => rule.header.type === 'agent_requested' && rule.name === input.name);
}

export function systemRules(selection: ReturnType<typeof selectRules>) {
  function conditional(rule: Rule) {
    return Array.isArray(rule.header.conditions) && rule.header.conditions.length > 0;
  }
  // Keep the shared prompt prefix independent of identity.
  return [false, true].flatMap(scoped => [
    ...selection.always.filter(rule => conditional(rule) === scoped).map(rule => rule.body),
    ...selection.requested.filter(rule => conditional(rule) === scoped)
      .map(rule => 'Available rule ' + rule.name + ': ' + rule.header.description),
  ]).join('\n\n');
}

// Only text read locally from the selected configuration can enter a system
// message. Neither the model's arguments nor the returned data supply text.
export function withGuidance(messages: BetaMessageParam[], requested: Rule[]) {
  const out: BetaMessageParam[] = [];
  let pending = new Map<string, Rule>();
  const loaded = new Set<Rule>();
  for (const message of messages) {
    out.push(message);
    const blocks = Array.isArray(message.content) ? message.content : [];
    if (message.role === 'assistant') {
      pending = new Map();
      for (const block of blocks) {
        if (block.type !== 'tool_use' || block.name !== 'read_guidance') continue;
        const rule = readRule(requested, block.input);
        if (rule) pending.set(block.id, rule);
      }
      continue;
    }
    const guidance: string[] = [];
    for (const block of blocks) {
      if (block.type !== 'tool_result' || block.is_error || block.content !== '{"loaded":true}') continue;
      const rule = pending.get(block.tool_use_id);
      if (rule && !loaded.has(rule)) {
        loaded.add(rule);
        guidance.push(rule.body);
      }
    }
    if (guidance.length) out.push({ role: 'system', content: 'Requested guidance follows.\n' + guidance.join('\n\n') });
    pending.clear();
  }
  return out;
}
