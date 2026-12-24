import { equivalent } from './explore/semanticSql.js';
import { normalize, toCubeQuery } from './exploreQuery.js';

// Only use field mode when Explore's editor preserves the converted query.
// SQL mode preserves the original statement and waits for an explicit Run.
export function chatExplore(sql, query, chartType) {
  if (typeof sql !== 'string' || !sql.trim() || sql.length > 8192) return null;
  if (query && ['bar', 'line', 'kpi', 'table'].includes(chartType) && equivalent(query, query)) {
    const q = normalize(query);
    const next = toCubeQuery(q);
    if (equivalent({ limit: next.limit, ...query }, next)) return { q, type: chartType };
  }
  return { sql };
}

let pending;
export function stageChatDraft(session, draft) {
  const hash = '#/explore?draft=' + crypto.getRandomValues(new Uint32Array(4)).join('-');
  pending = { hash, session, draft };
  return hash;
}

export function takeChatDraft(session, hash) {
  const value = pending;
  pending = null;
  return value && session && value.session === session && value.hash === hash ? value.draft : null;
}
