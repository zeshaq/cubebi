import type { Tool } from '@anthropic-ai/sdk/resources/messages';
import { queryTool, readSql } from './query.js';

export const toChartTool = {
  name: 'to_chart' as const,
  description: 'For a requested chart, convert the exact SELECT that produced the table into editable chart fields. Preserve the filters and grouping. Never add a breakdown to make a chart editable. This does not run or save the chart.',
  strict: true,
  input_schema: queryTool.input_schema,
} satisfies Tool;

type Entry = Record<string, unknown>;
type Chart = { query: Entry; chartType: 'line' | 'bar' | 'kpi' | 'table' };
const maxBytes = 64 * 1024;
const grains = new Set(['second', 'minute', 'hour', 'day', 'week', 'month', 'quarter', 'year']);

function object(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function only(value: Entry, keys: string[]) {
  return Object.keys(value).every(key => keys.includes(key));
}

function member(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z_]\w*\.[A-Za-z_]\w*$/.test(value);
}

function date(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function filter(value: unknown, dimensions: Set<string>) {
  if (!object(value) || !only(value, ['member', 'operator', 'values'])) return false;
  const { member: name, operator, values } = value;
  if (typeof operator !== 'string' || !member(name) || !dimensions.has(name)) return false;
  if (operator === 'set' || operator === 'notSet') return values === undefined || (Array.isArray(values) && !values.length);
  if (!Array.isArray(values) || !values.length) return false;
  if (!values.every(v => typeof v === 'string' && !/[\x00-\x1f\x7f]/.test(v))) return false;
  if (operator === 'equals' || operator === 'notEquals') return true;
  if (values.length !== 1) return false;
  if (operator === 'contains' || operator === 'notContains') return true;
  return ['lt', 'lte', 'gt', 'gte'].includes(operator) && /^-?\d+(\.\d+)?$/.test(values[0]);
}

// Accept only the subset Explore can edit without silently dropping a field.
// As in SqlWorkspace, omit an empty segments array from the Cube response.
export function editableChart(value: unknown, clauses = ''): Chart | null {
  if (!object(value)) return null;
  const { segments = [], ...query } = value;
  if (!Array.isArray(segments) || segments.length) return null;
  if (!only(query, ['measures', 'dimensions', 'timeDimensions', 'filters', 'order', 'limit'])) return null;
  const { measures = [], dimensions = [], timeDimensions = [], filters = [], order = [], limit } = query;
  if (!Array.isArray(measures) || !Array.isArray(dimensions)) return null;
  if (!Array.isArray(timeDimensions) || timeDimensions.length > 1) return null;
  if (limit !== undefined && !(typeof limit === 'number' && Number.isInteger(limit) && limit > 0 && limit <= 50000)) return null;

  const axes = [...dimensions];
  for (const time of timeDimensions) {
    if (!object(time) || !only(time, ['dimension', 'granularity', 'dateRange'])) return null;
    const range = time.dateRange;
    if (range !== undefined && (!Array.isArray(range) || range.length !== 2 || !range.every(date))) return null;
    if (typeof time.granularity !== 'string' || !grains.has(time.granularity)) return null;
    axes.push(time.dimension);
  }
  const names = [...measures, ...axes];
  const selected = new Set(names);
  if (!names.length || !names.every(member) || selected.size !== names.length) return null;
  if (new Set(names.map(n => n.split('.')[0])).size !== 1) return null;
  const filterable = new Set(axes);
  if (!Array.isArray(filters) || !filters.every(f => filter(f, filterable))) return null;
  const sorted = new Set<string>();
  const entries = object(order) ? Object.entries(order) : order;
  if (!Array.isArray(entries)) return null;
  for (const pair of entries) {
    if (!Array.isArray(pair) || pair.length !== 2 || !selected.has(pair[0]) || sorted.has(pair[0]) ||
        (pair[1] !== 'asc' && pair[1] !== 'desc')) return null;
    sorted.add(pair[0]);
  }

  // convert-query can return status=ok after dropping a SQL clause.
  // This catches missing clauses, not equivalence of individual expressions.
  if (/\bwhere\b/i.test(clauses) && !filters.length && !timeDimensions[0]?.dateRange) return null;
  if (/\border\s+by\b/i.test(clauses) && !entries.length) return null;
  if (/\blimit\b/i.test(clauses)) {
    const requested = /\blimit\s+(\d+)$/i.exec(clauses);
    if (!requested || Number(requested[1]) !== limit) return null;
  }

  // No rows or units are available yet. Avoid guessing cardinality or mixing units.
  if (measures.length === 1 && axes.length === 1) return { query, chartType: timeDimensions.length ? 'line' : 'bar' };
  if (!axes.length) return { query, chartType: measures.length <= 4 ? 'kpi' : 'table' };
  return { query, chartType: 'table' };
}

export async function toChart(cubeUrl: string, cubeToken: string, input: unknown, signal: AbortSignal): Promise<Chart | { error: string }> {
  signal.throwIfAborted();
  const sql = readSql(input);
  if (!sql) return { error: 'Supply only sql with one SELECT of at most 8192 characters, without comments.' };
  if (!cubeToken.trim()) return { error: 'Sign in to convert a query.' };
  // Consume quoted identifiers as a unit so their apostrophes cannot hide a later clause.
  const identifiers = sql.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"/g, text => text.startsWith("'") ? '?' : text);
  const clauses = identifiers.replace(/"(?:""|[^"])*"/g, '?');
  if (/\b__user\b/i.test(identifiers) || /\b(having|offset|union|intersect|except|fetch)\b/i.test(clauses)) {
    return { error: 'Use a simpler SELECT without identity overrides, set operations or unsupported clauses.' };
  }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
  try {
    const response = await fetch(new URL('/cubejs-api/v1/convert-query', cubeUrl), {
      method: 'POST',
      headers: { Authorization: cubeToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'sql', output: 'rest', query: sql }),
      redirect: 'error',
      signal: deadline,
    });
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
      await response.body?.cancel();
      throw new Error();
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxBytes) throw new Error();
      chunks.push(chunk);
    }
    deadline.throwIfAborted();
    const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (object(body) && body.status === 'ok' && !('error' in body)) {
      const result = editableChart(body.query, clauses);
      if (result) return result;
    }
    return { error: 'Cannot convert this result to an editable chart. Keep the original table and explain the limitation. Do not change the query.' };
  } catch {
    signal.throwIfAborted();
    return { error: 'Chart conversion unavailable. Check access and try again.' };
  }
}
