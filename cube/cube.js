// Cube Core configuration for CubeBI.
// JWTs are signed by cubebi-web with CUBEJS_API_SECRET; the browser never holds the secret.

const LOG_URL = process.env.CUBEBI_QUERY_LOG_URL; // e.g. http://web:8080/internal/query-log
const LOG_TOKEN = process.env.CUBEBI_INTERNAL_TOKEN;
const LOG_LEVEL = (process.env.CUBEJS_LOG_LEVEL || 'warn').toLowerCase();

// ---- Query log -----------------------------------------------------------------------
// Joins "Load Request SQL" (generated SQL) with the request's final outcome and ships
// one record per request to cubebi-web in small batches. Best effort: never throws,
// never blocks a query, drops records if the receiver is down.
const FINAL_ERRORS = new Set(['UserError', 'Orchestrator error', 'Internal Server Error']);
const sqlByRequest = new Map();
let batch = [];
let timer = null;

function flush() {
  timer = null;
  if (!batch.length || !LOG_URL) { batch = []; return; }
  const records = batch;
  batch = [];
  fetch(LOG_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cubebi-Internal': LOG_TOKEN || '' },
    body: JSON.stringify({ records }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => {});
}

function record(msg, p) {
  const requestId = p.requestId || null;
  const sql = requestId ? sqlByRequest.get(requestId) : undefined;
  if (requestId) sqlByRequest.delete(requestId);
  const ctx = p.securityContext || {};
  batch.push({
    request_id: requestId,
    status: msg === 'Load Request Success' ? 'success' : 'error',
    event: msg,
    api_type: p.apiType || null,
    user_sub: typeof ctx.sub === 'string' ? ctx.sub : null, // store identity only, not claims
    query: p.query ?? null,
    sql: sql ?? null,
    duration_ms: Number.isFinite(p.duration) ? Math.round(p.duration) : null,
    used_pre_aggregations: Array.isArray(p.queriesWithPreAggregations)
      ? p.queriesWithPreAggregations.length > 0
      : (p.queriesWithPreAggregations ?? 0) > 0,
    db_type: Array.isArray(p.dbType) ? p.dbType.join(',') : p.dbType ?? null,
    error: p.error ? String(p.error).slice(0, 4000) : null,
    at: new Date().toISOString(),
  });
  if (batch.length >= 50) flush();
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
    const { securityContext, ...rest } = params; // keep claims out of container logs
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
