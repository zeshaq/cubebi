import { listViews, listViewsTool } from './views.js';
import { query, queryTool } from './query.js';
import { toChart, toChartTool } from './chart.js';

// Context comes from the caller's authenticated session. Only name and
// input come from a tool request. Never merge model arguments into context.
type Context = Readonly<{ role: string; cubeUrl: string; cubeToken: string }>;

export function toolsFor(role: string) {
  switch (role) {
    case 'admin':
    case 'developer': return [listViewsTool, queryTool, toChartTool];
    case 'viewer':
    case 'explorer': return [listViewsTool];
    default: return [];
  }
}

export async function runTool({ role, cubeUrl, cubeToken }: Context, name: string, input: unknown, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!toolsFor(role).some(tool => tool.name === name) || !cubeToken.trim() || !cubeUrl.trim()) {
    return { error: 'Tool unavailable for this session.' };
  }
  if (name === 'query') return query(cubeUrl, cubeToken, input, signal);
  if (name === 'to_chart') return toChart(cubeUrl, cubeToken, input, signal);
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length) {
    return { error: 'list_views takes an empty object.' };
  }
  return listViews(cubeUrl, cubeToken, signal);
}
