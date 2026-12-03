// Cube Core configuration for CubeBI.
// JWTs are signed by cubebi-platform with CUBEJS_API_SECRET; the browser never holds the secret.

const LOG_URL = process.env.CUBEBI_QUERY_LOG_URL; // e.g. http://platform:8080/internal/query-log
const LOG_TOKEN = process.env.CUBEBI_INTERNAL_TOKEN;
const LOG_LEVEL = (process.env.CUBEJS_LOG_LEVEL || 'warn').toLowerCase();

// ---- Query log -----------------------------------------------------------------------
// Joins "Load Request SQL" (generated SQL) with the request's final outcome and ships
// one record per request to cubebi-platform in small batches. Best effort: never throws
// (not even from its timer, where a throw would stop the Cube process), never blocks a
// query, drops records if the receiver is down (and says so in the log).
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

// Bounds on what a record keeps, in bytes of UTF-8 of each field's JSON text as it goes
// into the batch. A batch holds at most BATCH_RECORDS records; with every field at its
// bound a record is under 16 KB of JSON, so a full batch stays under 800 KB, well below
// the receiver's 1 MB body limit. Any caller can put text into `query` (and through it
// into `sql` and `error`), so none of these may be unbounded.
const BATCH_RECORDS = 50;
const MAX_BYTES = {
  query: 8192, // larger, or not serialisable: a placeholder object takes its place
  sql: 4096, // longer text is cut and ends with TRUNCATED
  error: 2048,
  request_id: 256,
  user_sub: 256,
  event: 128,
  api_type: 64,
  db_type: 128,
};
const TRUNCATED = ' [truncated]';

const sqlByRequest = new Map();
const pending = new Map(); // request id -> record, so a request yields one row
const placeholders = new WeakSet(); // the placeholder objects boundQuery made
let anonymous = 0;
let timer = null;
let lastDropWarning = 0;

// Bytes of UTF-8 in the JSON text of a string (a lone surrogate is written as \udXXX).
function jsonBytes(s) {
  return Buffer.byteLength(JSON.stringify(s));
}

// The value as text whose JSON text takes at most maxBytes bytes; longer text is cut and
// marked. null and undefined stay null. Never splits a surrogate pair.
function boundText(value, maxBytes) {
  if (value == null) return null;
  const s = String(value);
  if (s.length <= maxBytes - 2 && jsonBytes(s) <= maxBytes) return s;
  let n = Math.min(s.length, Math.max(0, maxBytes - TRUNCATED.length - 2));
  for (;;) {
    if (n > 0 && /[\uD800-\uDBFF]/.test(s[n - 1])) n--;
    const cut = s.slice(0, n) + TRUNCATED;
    if (jsonBytes(cut) <= maxBytes || n === 0) return n === 0 ? TRUNCATED.trim() : cut;
    n = Math.floor(n * 0.9);
  }
}

function placeholder(reason, bytes) {
  const p = { omitted: true, reason };
  if (bytes !== undefined) {
    p.bytes = bytes;
    p.limit_bytes = MAX_BYTES.query;
  }
  placeholders.add(p);
  return p;
}

// What a record keeps of a query: a copy of it when it serialises and its JSON text is
// within the bound, else a placeholder that says why it was left out (and its size if
// known). The query never leaves this function unserialised, so the timer cannot meet it.
function boundQuery(query) {
  if (query == null) return null;
  if (placeholders.has(query)) return query;
  let json;
  try {
    json = JSON.stringify(query);
  } catch {
    return placeholder('not serialisable'); // e.g. nested deeper than the stack allows
  }
  if (json === undefined) return null;
  const bytes = Buffer.byteLength(json);
  if (bytes > MAX_BYTES.query) return placeholder('too large', bytes);
  try {
    return JSON.parse(json); // a copy: what is sent is exactly what was measured
  } catch {
    return placeholder('not serialisable');
  }
}

function warnDropped(count, reason) {
  const now = Date.now();
  if (now - lastDropWarning < 60000) return; // at most one warning a minute
  lastDropWarning = now;
  console.error(JSON.stringify({ message: 'Query log records dropped', count, reason }));
}

// Runs from a timer: anything thrown here would be uncaught and stop the Cube process,
// so every step is inside a try, and each record is serialised on its own.
function flush() {
  timer = null;
  let count = 0;
  try {
    const records = [...pending.values()];
    pending.clear();
    count = records.length;
    if (!records.length || !LOG_URL) return;
    const parts = [];
    let tooLarge = 0;
    let notSerialisable = 0;
    let dropped = 0;
    for (const r of records) {
      if (placeholders.has(r.query)) {
        if (r.query.reason === 'too large') tooLarge++;
        else notSerialisable++;
      }
      try {
        const json = JSON.stringify(r);
        if (typeof json !== 'string') throw new TypeError('no JSON text');
        parts.push(json);
      } catch {
        dropped++; // should not happen once the fields are bounded; never let it throw
      }
    }
    if (tooLarge || notSerialisable || dropped) {
      // Counts only: never a record's content, which may hold a caller's query.
      console.error(
        JSON.stringify({
          message: 'Query log records bounded',
          queriesOmittedTooLarge: tooLarge,
          queriesOmittedNotSerialisable: notSerialisable,
          recordsDroppedNotSerialisable: dropped,
        }),
      );
    }
    if (!parts.length) return;
    const sent = parts.length;
    fetch(LOG_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cubebi-Internal': LOG_TOKEN || '' },
      body: `{"records":[${parts.join(',')}]}`,
      signal: AbortSignal.timeout(5000),
    })
      .then((res) => { if (!res.ok) warnDropped(sent, `receiver answered HTTP ${res.status}`); })
      .catch((e) => warnDropped(sent, e?.message || 'request failed'));
  } catch {
    try {
      warnDropped(count, 'could not build the batch');
    } catch {
      // nothing left to do; never throw from the timer
    }
  }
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
    request_id: boundText(requestId, MAX_BYTES.request_id),
    status,
    event: boundText(msg, MAX_BYTES.event),
    api_type: boundText(p.apiType || previous?.api_type || null, MAX_BYTES.api_type),
    // identity only, not claims
    user_sub: boundText(typeof ctx.sub === 'string' ? ctx.sub : previous?.user_sub ?? null, MAX_BYTES.user_sub),
    query: p.query != null ? boundQuery(p.query) : previous?.query ?? null,
    sql: boundText(sql, MAX_BYTES.sql),
    duration_ms: Number.isFinite(p.duration) ? Math.round(p.duration) : previous?.duration_ms ?? null,
    used_pre_aggregations: Array.isArray(p.queriesWithPreAggregations)
      ? p.queriesWithPreAggregations.length > 0
      : (p.queriesWithPreAggregations ?? 0) > 0,
    db_type: boundText(
      Array.isArray(p.dbType) ? p.dbType.join(',') : p.dbType ?? previous?.db_type ?? null,
      MAX_BYTES.db_type,
    ),
    error: p.error ? boundText(p.error, MAX_BYTES.error) : null,
    at: previous?.at || new Date().toISOString(),
  });
  if (pending.size >= BATCH_RECORDS) flush();
  else if (!timer) timer = setTimeout(flush, 2000);
}

function logger(msg, params = {}) {
  try {
    if (msg === 'Load Request SQL' && params.requestId) {
      if (sqlByRequest.size > 5000) sqlByRequest.clear(); // bound memory if outcomes never arrive
      const sql = params.sqlQuery?.sql?.[0];
      if (sql) sqlByRequest.set(params.requestId, boundText(sql, MAX_BYTES.sql));
    } else if (msg === 'Load Request Success' || FINAL_ERRORS.has(msg)) {
      record(msg, params);
    }
  } catch {
    // never let logging break query processing
  }
  try {
    // Keep container logs useful: warnings and errors always, everything at info/trace.
    const isProblem = params.error || params.warning || /error/i.test(msg);
    if (isProblem || LOG_LEVEL === 'info' || LOG_LEVEL === 'trace') {
      // Never write credentials or claims to container logs: Cube passes the rejected
      // token on auth failures and the security context on most events.
      const { securityContext, token, ...rest } = params;
      let line;
      try {
        line = JSON.stringify({ message: msg, ...rest });
      } catch {
        // e.g. a query nested deeper than the stack allows: the event's name only
        line = JSON.stringify({ message: String(msg), logLine: 'omitted: not serialisable' });
      }
      console.log(line);
    }
  } catch {
    // never let logging break query processing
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
