import { toolResult } from './untrusted.js';
import { listViews, listViewsTool } from './views.js';
import { query, queryTool } from './query.js';
import { toChart, toChartTool } from './chart.js';
import { getReport, getReportTool, saveReport, saveReportTool, type ReportHost } from './reports.js';

// Context comes from the caller's authenticated session. Only name and
// input come from a tool request. Never merge model arguments into context.
type Context = Readonly<{ role: string; cubeUrl: string; cubeToken: string; reports?: ReportHost }>;

export function toolsFor(role: string, reports?: ReportHost) {
  if (!['admin', 'developer', 'explorer', 'viewer'].includes(role)) return [];
  const sql = role === 'admin' || role === 'developer';
  return [
    listViewsTool,
    ...(sql ? [queryTool, toChartTool] : []),
    ...(reports ? [getReportTool] : []),
    ...(reports?.approve && role !== 'viewer' ? [saveReportTool] : []),
  ];
}

export async function runTool({ role, cubeUrl, cubeToken, reports }: Context, name: string, input: unknown, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!toolsFor(role, reports).some(tool => tool.name === name) || !cubeToken.trim() || !cubeUrl.trim()) {
    return { error: 'Tool unavailable for this session.' };
  }
  if (reports && name === 'get_report') return getReport(reports, input, signal, role);
  if (reports && name === 'save_report') return saveReport(reports, input, signal);
  if (name === 'query') return query(cubeUrl, cubeToken, input, signal);
  if (name === 'to_chart') return toChart(cubeUrl, cubeToken, input, signal);
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length) {
    return { error: 'list_views takes an empty object.' };
  }
  return listViews(cubeUrl, cubeToken, signal);
}

// Only the orchestrator supplies the id and context. Never interpret fields
// inside the returned data as another action or as an approval.
export async function runToolResult(context: Context, id: string, name: string, input: unknown, signal: AbortSignal) {
  return toolResult(id, await runTool(context, name, input, signal));
}
