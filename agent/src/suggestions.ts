import type { Config } from './config.js';
import { listViews } from './views.js';

type Group = { view: string; questions: string[] };

export function visibleSuggestions(settings: Record<string, unknown>, visible: string[]): Group[] {
  const configured = settings.suggestions;
  const allow = settings.accessible_views;
  if (!configured || typeof configured !== 'object' || Array.isArray(configured)) return [];
  if (allow !== undefined && (!Array.isArray(allow) || !allow.every(name => typeof name === 'string'))) return [];
  const accessible = Array.isArray(allow) ? new Set<string>(allow) : undefined;
  const names = new Set(visible);
  const result: Group[] = [];
  for (const [view, value] of Object.entries(configured)) {
    if (!names.has(view) || accessible?.has(view) === false || !Array.isArray(value)) continue;
    const questions = value.filter((q): q is string => typeof q === 'string' && !!q.trim() && q.length <= 16384).slice(0, 4);
    if (questions.length) result.push({ view, questions });
  }
  return result;
}

export async function suggestions(config: Config, cubeToken: string, signal: AbortSignal): Promise<Group[]> {
  if (!config.settings.suggestions) return [];
  try {
    const catalogue = await listViews('http://cube:4000', cubeToken, signal);
    if (!catalogue || typeof catalogue !== 'object' || !('views' in catalogue) || !Array.isArray(catalogue.views)) return [];
    return visibleSuggestions(config.settings, catalogue.views.map(({name}) => name));
  } catch {
    signal.throwIfAborted();
    return [];
  }
}
