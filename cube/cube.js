// Cube Core configuration for CubeBI.
// JWTs are signed by cubebi-platform with CUBEJS_API_SECRET; the browser never holds the secret.

const LOG_URL = process.env.CUBEBI_QUERY_LOG_URL; // e.g. http://platform:8080/internal/query-log
const LOG_TOKEN = process.env.CUBEBI_INTERNAL_TOKEN;
const LOG_LEVEL = (process.env.CUBEJS_LOG_LEVEL || 'warn').toLowerCase();

// ---- Query log -----------------------------------------------------------------------
// Joins "Load Request SQL" (generated SQL) with the request's final outcome and ships
// one record per request to cubebi-platform in small batches. Best effort: never throws,
// never blocks a query, drops records if the receiver is down (and says so in the log).
//
// Final error events, as emitted by Cube 1.8.35. Names are not a documented contract;
// scripts/verify.sh checks that failing REST and SQL requests are recorded.
const FINAL_ERRORS = new Set([
  'UserError', // query references something that does not exist
  'User Error', // gateway validation, e.g. an empty query
  'Cube SQL Error', // SQL API / cubesql planning or execution error
  'Orchestrator error',
  'Internal Server Error',
  'Forbidden', // API scope refused
]);
const sqlByRequest = new Map();
const pending = new Map(); // request id -> record, so a request yields one row
let anonymous = 0;
let timer = null;
let lastDropWarning = 0;

function warnDropped(count, reason) {
  const now = Date.now();
  if (now - lastDropWarning < 60000) return; // at most one warning a minute
  lastDropWarning = now;
  console.error(JSON.stringify({ message: 'Query log records dropped', count, reason }));
}

function flush() {
  timer = null;
  const records = [...pending.values()];
  pending.clear();
  if (!records.length || !LOG_URL) return;
  fetch(LOG_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cubebi-Internal': LOG_TOKEN || '' },
    body: JSON.stringify({ records }),
    signal: AbortSignal.timeout(5000),
  })
    .then((res) => { if (!res.ok) warnDropped(records.length, `receiver answered HTTP ${res.status}`); })
    .catch((e) => warnDropped(records.length, e.message));
}

function record(msg, p) {
  const requestId = p.requestId || null;
  const key = requestId || `anonymous-${++anonymous}`;
  const status = msg === 'Load Request Success' ? 'success' : 'error';
  const previous = pending.get(key);
  // Cube can report success and then an error for the same request (e.g. a hidden member).
  // The client saw the error, so the error wins.
  if (previous && previous.status === 'error' && status === 'success') return;
  const sql = (requestId && sqlByRequest.get(requestId)) || previous?.sql || null;
  if (requestId) sqlByRequest.delete(requestId);
  const ctx = p.securityContext || {};
  pending.set(key, {
    request_id: requestId,
    status,
    event: msg,
    api_type: p.apiType || previous?.api_type || null,
    user_sub: typeof ctx.sub === 'string' ? ctx.sub : previous?.user_sub ?? null, // identity only, not claims
    query: p.query ?? previous?.query ?? null,
    sql,
    duration_ms: Number.isFinite(p.duration) ? Math.round(p.duration) : previous?.duration_ms ?? null,
    used_pre_aggregations: Array.isArray(p.queriesWithPreAggregations)
      ? p.queriesWithPreAggregations.length > 0
      : (p.queriesWithPreAggregations ?? 0) > 0,
    db_type: Array.isArray(p.dbType) ? p.dbType.join(',') : p.dbType ?? previous?.db_type ?? null,
    error: p.error ? String(p.error).slice(0, 4000) : null,
    at: previous?.at || new Date().toISOString(),
  });
  if (pending.size >= 50) flush();
  else if (!timer) timer = setTimeout(flush, 2000);
}

function logger(msg, params = {}) {
  try {
    if (msg === 'Load Request SQL' && params.requestId) {
      if (sqlByRequest.size > 5000) sqlByRequest.clear(); // bound memory if outcomes never arrive
      const sql = params.sqlQuery?.sql?.[0];
      if (sql) sqlByRequest.set(params.requestId, sql);
    } else if (msg === 'Load Request Success' || FINAL_ERRORS.has(msg)) {
      record(msg, params);
    }
  } catch {
    // never let logging break query processing
  }
  // Keep container logs useful: warnings and errors always, everything at info/trace.
  const isProblem = params.error || params.warning || /error/i.test(msg);
  if (isProblem || LOG_LEVEL === 'info' || LOG_LEVEL === 'trace') {
    // Never write credentials or claims to container logs: Cube passes the rejected
    // token on auth failures and the security context on most events.
    const { securityContext, token, ...rest } = params;
    console.log(JSON.stringify({ message: msg, ...rest }));
  }
}

module.exports = {
  // No custom checkAuth on purpose. Defining one REPLACES Cube's built-in JWT verification
  // (it does not add to it), so a hook that only checks "is a token present" accepts any
  // token. The built-in check verifies the signature against CUBEJS_API_SECRET and puts
  // the token's claims in the security context. scripts/verify.sh tests this.

  // Access policies with `group:` match against these. Groups arrive in the JWT as
  // cubeCloud.groups (minted by the platform). Without this hook only `group: "*"` matches.
  contextToGroups: ({ securityContext }) => {
    const groups = securityContext?.cubeCloud?.groups;
    return Array.isArray(groups) ? groups : [];
  },

  logger,
};
