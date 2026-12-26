// Cube Core configuration for CubeBI.
// JWTs are signed by the platform service with CUBEJS_API_SECRET; the browser never holds the secret.

const LOG_URL = process.env.CUBEBI_QUERY_LOG_URL; // e.g. http://platform:8080/internal/query-log
const LOG_TOKEN = process.env.CUBEBI_INTERNAL_TOKEN;
const LOG_LEVEL = (process.env.CUBEJS_LOG_LEVEL || 'warn').toLowerCase();

// ---- Query log -----------------------------------------------------------------------
// Joins "Load Request SQL" (generated SQL) with the request's final outcome and ships
// one record per request to the platform service in small batches. Best effort: never throws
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
  query: 8192, // larger, too deep or not serialisable: a placeholder object takes its place
  placeholder: 4096, // a placeholder with its summary; below `query`, so a record's worst case is unchanged
  sql: 4096, // longer text is cut and ends with TRUNCATED
  error: 2048,
  request_id: 256,
  user_sub: 256,
  event: 128,
  api_type: 64,
  db_type: 128,
  log_line: 16384, // a line the hook writes to the container log
};
// Objects and arrays nested in a query, at most. Far below the depth at which Node's
// JSON.stringify gives up (about 3,837 levels in the receiver's Node 22, about 4,000 in
// Cube's Node 24); a deeper query is stored as a placeholder ("too deep").
const MAX_DEPTH = 100;
const WALK_STEPS = 100000; // the depth check gives up after this many values (JSON.stringify decides then)
const TRUNCATED = ' [truncated]';

// What a placeholder's summary keeps, tried in this order until the placeholder's JSON
// text fits MAX_BYTES.placeholder: entries per list, bytes per member name, bytes per
// short string (operator, granularity, date range, limit), bytes of SQL text, queries of
// a multi-query request. Filter values are never read.
const SUMMARY_CAPS = [
  { items: 10, name: 128, short: 64, sql: 2048, queries: 3 },
  { items: 5, name: 64, short: 32, sql: 1024, queries: 2 },
  { items: 2, name: 32, short: 32, sql: 256, queries: 1 },
];
const FILTER_DEPTH = 8; // nested `and`/`or` levels the summary follows
const FILTER_SCAN = 1000; // filter entries the summary looks at, at most

const observations = new Map();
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

// boundText that never throws (String() of an object can): null when the value has no text.
function safeText(value, maxBytes) {
  try {
    return boundText(value, maxBytes);
  } catch {
    return null;
  }
}

// ---- The summary of a query left out of a record -------------------------------------
// Only strings are taken (never String() of an object), lone surrogates and NUL become
// U+FFFD (Postgres jsonb refuses both, which would cost the record), and each is cut to
// its bound. Anything left out sets `truncated`; capped lists count the rest in `more`.
// May throw on a hostile query (a getter, a Proxy); placeholder() catches that.
const UNSTORABLE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]|\u0000/g;

function summaryText(s, maxBytes, state) {
  const cleaned = s.slice(0, maxBytes).replace(UNSTORABLE, '�');
  const kept = boundText(cleaned, maxBytes);
  if (kept !== s) state.truncated = true;
  return kept;
}

function addMore(state, key, n) {
  state.truncated = true;
  state.more[key] = (state.more[key] || 0) + n;
}

// The first caps.items entries of a list, each mapped by `take` (undefined: left out).
function capped(list, key, caps, state, take) {
  if (!Array.isArray(list)) return undefined;
  const n = list.length;
  const out = [];
  for (let i = 0; i < Math.min(n, caps.items); i++) {
    const v = take(list[i]);
    if (v === undefined) state.truncated = true;
    else out.push(v);
  }
  if (n > caps.items) addMore(state, key, n - caps.items);
  return out;
}

function shortValue(v, caps, state) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && jsonBytes(v) <= caps.short) return summaryText(v, caps.short, state);
  if (v !== undefined) state.truncated = true; // present, but not a short string
  return undefined;
}

// Member names and operators of `filters`, following `and`/`or` up to FILTER_DEPTH.
function filterSummary(filters, caps, state) {
  if (!Array.isArray(filters)) return undefined;
  const out = [];
  let found = 0;
  let scanned = 0;
  const visit = (list, depth) => {
    const n = list.length;
    for (let i = 0; i < n; i++) {
      if (++scanned > FILTER_SCAN) {
        state.truncated = true;
        return;
      }
      const f = list[i];
      if (f === null || typeof f !== 'object') continue;
      const logical = Array.isArray(f.or) ? f.or : Array.isArray(f.and) ? f.and : null;
      if (logical) {
        if (depth < FILTER_DEPTH) visit(logical, depth + 1);
        else state.truncated = true;
        continue;
      }
      const member = typeof f.member === 'string' ? f.member : typeof f.dimension === 'string' ? f.dimension : null;
      found++;
      if (out.length >= caps.items) continue;
      const entry = {};
      if (member !== null) entry.member = summaryText(member, caps.name, state);
      if (typeof f.operator === 'string') entry.operator = summaryText(f.operator, caps.short, state);
      out.push(entry);
    }
  };
  visit(filters, 1);
  if (found > out.length) addMore(state, 'filters', found - out.length);
  return out;
}

function orderSummary(order, caps, state) {
  if (Array.isArray(order)) {
    return capped(order, 'order', caps, state, (e) =>
      Array.isArray(e) && typeof e[0] === 'string' ? summaryText(e[0], caps.name, state) : undefined,
    );
  }
  if (order !== null && typeof order === 'object') {
    return capped(Object.keys(order), 'order', caps, state, (k) => summaryText(k, caps.name, state));
  }
  return undefined;
}

function summariseOne(q, caps, state) {
  const s = {};
  if (q === null || typeof q !== 'object' || Array.isArray(q)) return s;
  const name = (v) => (typeof v === 'string' ? summaryText(v, caps.name, state) : undefined);
  for (const key of ['measures', 'dimensions', 'segments']) {
    const list = capped(q[key], key, caps, state, name);
    if (list !== undefined) s[key] = list;
  }
  const td = capped(q.timeDimensions, 'timeDimensions', caps, state, (t) => {
    if (t === null || typeof t !== 'object') return undefined;
    const e = {};
    if (typeof t.dimension === 'string') e.dimension = summaryText(t.dimension, caps.name, state);
    const g = shortValue(t.granularity, caps, state);
    if (g !== undefined) e.granularity = g;
    const dr = t.dateRange;
    if (Array.isArray(dr)) {
      if (dr.length === 2 && typeof dr[0] === 'string' && typeof dr[1] === 'string') {
        const a = shortValue(dr[0], caps, state);
        const b = shortValue(dr[1], caps, state);
        if (a !== undefined && b !== undefined) e.dateRange = [a, b];
      } else state.truncated = true;
    } else {
      const r = shortValue(dr, caps, state);
      if (r !== undefined) e.dateRange = r;
    }
    return e;
  });
  if (td !== undefined) s.timeDimensions = td;
  const filters = filterSummary(q.filters, caps, state);
  if (filters !== undefined) s.filters = filters;
  const limit = shortValue(q.limit, caps, state);
  if (limit !== undefined) s.limit = limit;
  const order = orderSummary(q.order, caps, state);
  if (order !== undefined) s.order = order;
  // A SQL API request has no structured query: Cube passes {"sql": "<the statement>"}.
  if (typeof q.sql === 'string') s.sql = summaryText(q.sql, caps.sql, state);
  return s;
}

function summarise(query, caps) {
  const state = { truncated: false, more: {} };
  let s;
  if (Array.isArray(query)) {
    // A multi-query request (Cube's blending queries): the first few, each summarised.
    const n = query.length;
    const queries = [];
    for (let i = 0; i < Math.min(n, caps.queries); i++) queries.push(summariseOne(query[i], caps, state));
    if (n > caps.queries) addMore(state, 'queries', n - caps.queries);
    s = { queries };
  } else {
    s = summariseOne(query, caps, state);
  }
  if (Object.keys(state.more).length) s.more = state.more;
  if (state.truncated) s.truncated = true;
  return s;
}

// A placeholder for a query left out of a record, with a summary of `source` when one can
// be built within MAX_BYTES.placeholder; on any failure, the placeholder without it.
function placeholder(reason, extra, source) {
  const base = { omitted: true, reason, ...extra };
  let p = base;
  try {
    for (const caps of SUMMARY_CAPS) {
      const withSummary = { ...base, summary: summarise(source, caps) };
      if (Buffer.byteLength(JSON.stringify(withSummary)) <= MAX_BYTES.placeholder) {
        p = withSummary;
        break;
      }
    }
  } catch {
    p = base;
  }
  placeholders.add(p);
  return p;
}

// 'too deep' when objects and arrays are nested more than MAX_DEPTH levels, 'circular'
// when a value contains itself, else null (also when it gives up after WALK_STEPS values
// or a getter or Proxy throws: JSON.stringify then decides). No recursion; never throws.
function depthCheck(value) {
  try {
    if (value === null || typeof value !== 'object') return null;
    const onPath = new Set();
    const stack = [{ v: value, d: 1 }];
    let steps = 0;
    while (stack.length) {
      const top = stack.pop();
      if (top.leave) {
        onPath.delete(top.v);
        continue;
      }
      if (top.d > MAX_DEPTH) return 'too deep';
      if (onPath.has(top.v)) return 'circular';
      onPath.add(top.v);
      stack.push({ leave: true, v: top.v });
      const keys = Array.isArray(top.v) ? null : Object.keys(top.v);
      const n = keys ? keys.length : top.v.length;
      for (let i = 0; i < n; i++) {
        if (++steps > WALK_STEPS) return null;
        const c = keys ? top.v[keys[i]] : top.v[i];
        if (c !== null && typeof c === 'object') stack.push({ v: c, d: top.d + 1 });
      }
    }
    return null;
  } catch {
    return null;
  }
}

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// What a record keeps of a query: a copy of it when it serialises, its JSON text is
// within the bound and it is nested at most MAX_DEPTH levels, else a placeholder that
// says why it was left out (with its size if known, and a summary). The query never
// leaves this function unserialised, so the timer cannot meet it.
function boundQuery(query) {
  if (query == null) return null;
  if (placeholders.has(query)) return query;
  if (depthCheck(query) === 'too deep') return placeholder('too deep', { depth_limit: MAX_DEPTH }, query);
  let json;
  try {
    json = JSON.stringify(query);
  } catch {
    return placeholder('not serialisable', {}, query); // e.g. a circular value or a BigInt
  }
  if (json === undefined) return null;
  const bytes = Buffer.byteLength(json);
  if (bytes > MAX_BYTES.query) return placeholder('too large', { bytes, limit_bytes: MAX_BYTES.query }, query);
  let copy;
  try {
    copy = JSON.parse(json); // a copy: what is sent is exactly what was measured
  } catch {
    return placeholder('not serialisable', {}, query);
  }
  // Again on the copy: a toJSON method can return something deeper than the query looked.
  if (depthCheck(copy) === 'too deep') return placeholder('too deep', { depth_limit: MAX_DEPTH }, copy);
  // A stored query with a top-level "omitted" key is always one the hook made: a caller's
  // query that has that key itself is kept inside a wrapper that says so.
  if (copy !== null && typeof copy === 'object' && !Array.isArray(copy) && hasOwn(copy, 'omitted')) {
    const wrapped = { omitted: false, reason: 'shaped like a placeholder', query: copy };
    const wrappedBytes = Buffer.byteLength(JSON.stringify(wrapped));
    if (wrappedBytes > MAX_BYTES.query) {
      return placeholder('too large', { bytes: wrappedBytes, limit_bytes: MAX_BYTES.query }, copy);
    }
    return wrapped;
  }
  return copy;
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
    let tooDeep = 0;
    let notSerialisable = 0;
    let dropped = 0;
    for (const r of records) {
      if (placeholders.has(r.query)) {
        if (r.query.reason === 'too large') tooLarge++;
        else if (r.query.reason === 'too deep') tooDeep++;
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
    if (tooLarge || tooDeep || notSerialisable || dropped) {
      // Counts only: never a record's content, which may hold a caller's query.
      console.error(
        JSON.stringify({
          message: 'Query log records bounded',
          queriesOmittedTooLarge: tooLarge,
          queriesOmittedTooDeep: tooDeep,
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

// Cube 1.8.35 emits one Load Request SQL per constituent query on both REST and
// SQL. Keep just the bounded SQL and scalar observations, never keys or bindings.
function observe(msg, p) {
  const id = p.requestId;
  if (!id) return;
  if (msg === 'Load Request') {
    observations.delete(id);
    return;
  }
  let state = observations.get(id);
  if (msg === 'Load Request SQL') {
    if (!state) {
      if (observations.size >= 5000) observations.delete(observations.keys().next().value);
      state = {};
      observations.set(id, state);
    }
    const sql = p.sqlQuery?.sql?.[0];
    if (sql) state.sql = boundText(sql, MAX_BYTES.sql);
    if (Array.isArray(p.sqlQuery?.preAggregations) && p.sqlQuery.preAggregations.length) state.rollup = true;
    return;
  }
  if (!state || p.renewCycle) return;
  if (msg === 'Performing query') {
    // QueryQueue does not tag primaryQuery. QueryCache uses [sql, values,
    // rollups] or [sql, values] for external execution. Exclude refresh keys
    // (four elements) and pre-aggregation builds. Parallel waits can overlap.
    const k = p.queryKey;
    const ms = p.timeInQueue;
    if (!p.preAggregationId && Array.isArray(k) && (k.length === 2 || (k.length === 3 && Array.isArray(k[2]))) &&
        Number.isInteger(ms) && ms >= 0 && ms <= 2147483647) {
      state.wait = Math.max(state.wait ?? 0, ms);
    }
  } else if (p.primaryQuery === true) {
    // A single miss makes the whole request a miss. External queries can
    // bypass the result cache entirely, going straight to Executing SQL.
    if (msg === 'Using cache for') state.hit ??= true;
    if (msg === 'Missing cache for' || msg === 'Waiting for renew' || msg === 'Force no cache for' ||
        (msg === 'Executing SQL' && p.queryKey?.length === 2)) state.hit = false;
  }
}

// `boundedQuery()` gives what the record keeps of p.query (boundQuery, made once per event).
function record(msg, p, boundedQuery) {
  const requestId = p.requestId || null;
  const key = requestId || `anonymous-${++anonymous}`;
  const status = msg === 'Load Request Success' ? 'success' : 'error';
  const previous = pending.get(key);
  const state = observations.get(requestId);
  observations.delete(requestId);
  // Cube can report success and then an error for the same request (e.g. a hidden member).
  // The client saw the error, so the error wins.
  if (previous && previous.status === 'error' && status === 'success') return;
  const preAggregations = p.queriesWithPreAggregations;
  const ctx = p.securityContext || {};
  pending.set(key, {
    request_id: boundText(requestId, MAX_BYTES.request_id),
    status,
    event: boundText(msg, MAX_BYTES.event),
    api_type: boundText(p.apiType || previous?.api_type || null, MAX_BYTES.api_type),
    // identity only, not claims
    user_sub: boundText(typeof ctx.sub === 'string' ? ctx.sub : previous?.user_sub ?? null, MAX_BYTES.user_sub),
    query: p.query != null ? boundedQuery() : previous?.query ?? null,
    sql: state?.sql ?? previous?.sql ?? null,
    duration_ms: Number.isFinite(p.duration) ? Math.round(p.duration) : previous?.duration_ms ?? null,
    queue_wait_ms: state?.hit === true ? null : state?.wait ?? previous?.queue_wait_ms ?? null,
    cache_hit: state?.hit ?? previous?.cache_hit ?? null,
    // SQL omits the REST count. Only infer usage from a successful plan.
    used_pre_aggregations: preAggregations == null
      ? previous?.used_pre_aggregations ?? (status === 'success' && state?.rollup === true)
      : (Array.isArray(preAggregations) ? preAggregations.length : preAggregations) > 0,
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

// The container-log line of an event, without `securityContext` and `token` (Cube passes
// the rejected token on auth failures and the security context on most events). The query
// is written as the record keeps it (over the bound: the placeholder with its summary).
// A line that cannot be serialised, or is over MAX_BYTES.log_line, is replaced by a short
// one: the event, the request id and the error text, bounded (and, for a line that was
// only too long, the bounded query), plus `logLine` saying why.
function logLine(msg, params, boundedQuery) {
  const { securityContext, token, ...rest } = params;
  let why = 'not serialisable';
  try {
    if (rest.query != null) rest.query = boundedQuery();
    const line = JSON.stringify({ message: msg, ...rest });
    if (typeof line === 'string' && Buffer.byteLength(line) <= MAX_BYTES.log_line) return line;
    if (typeof line === 'string') why = `over ${MAX_BYTES.log_line} bytes`;
  } catch {
    // e.g. a BigInt or a circular value in a field other than the query
  }
  const short = { message: safeText(msg, MAX_BYTES.event) };
  const requestId = safeText(rest.requestId, MAX_BYTES.request_id);
  if (requestId !== null) short.requestId = requestId;
  const error = rest.error ? safeText(rest.error, MAX_BYTES.error) : null;
  if (error !== null) short.error = error;
  if (why !== 'not serialisable' && rest.query != null) short.query = rest.query; // already bounded
  short.logLine = `other fields omitted: ${why}`;
  return JSON.stringify(short);
}

function logger(msg, params = {}) {
  const succeeded = msg === 'Load Request Success';
  const completed = succeeded || FINAL_ERRORS.has(msg);
  let bounded;
  const boundedQuery = () => (bounded === undefined ? (bounded = boundQuery(params.query)) : bounded);
  try {
    if (completed) record(msg, params, boundedQuery);
    else observe(msg, params);
  } catch {
    // never let logging break query processing
  }
  try {
    if (completed && process.env.CUBEBI_OBSERVABILITY === 'true') {
      const id = params.requestId;
      const requestId = typeof id === 'string'
        ? /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i.exec(id)?.[0]
        : undefined;
      if (requestId) {
        console.log(JSON.stringify({ service: 'cube', event: 'query', requestId, outcome: succeeded ? 'ok' : 'failed' }));
      }
    }
  } catch {
    // never let telemetry break query processing
  }
  try {
    // Keep container logs useful: warnings and errors always, everything at info/trace.
    const isProblem = params.error || params.warning || /error/i.test(msg);
    if (isProblem || LOG_LEVEL === 'info' || LOG_LEVEL === 'trace') console.log(logLine(msg, params, boundedQuery));
  } catch {
    // never let logging break query processing
  }
}

// ---- Masked members read through member expressions (plan 1.4 package 2, G1 B1 and S1, D-1.4-b, ADR 0030) -------
// Cube masks a member a person may not read (the access policies of the views, member_masking) by rendering it as
// NULL, but only where the query names the member itself. Cube's SQL interface (cubesql, which the platform forwards)
// turns an aggregate it cannot express as a plain member into a member expression: a "PatchMeasure" over a source
// measure (AVG, MIN, MAX, COUNT(DISTINCT) or SUM(...) FILTER (...) of cost) or an "SqlFunction" over a SQL template.
// Cube 1.8.35 lists the source in maskedMembers and then renders the patched measure from its real SQL, unmasked.
// And a statement that names no member at all (SELECT COUNT(1) FROM sales) gets no row filter, because Cube builds the
// row filter from the members a query names.
//
// queryRewrite runs after Cube's access policies (the gateway calls it with maskedMembers on the query) and refuses:
//   - a query holding a member expression whose source is a member the query masks: the source measure of a
//     PatchMeasure, or a member a template names as ${view.member} (an SqlFunction's SQL, a PatchMeasure's filters);
//   - a query that names no member of its own: no member in measures, dimensions, segments, timeDimensions or filters,
//     and no member expression with a source;
//   - a query whose join condition (subqueryJoins[].on, cubesql's join of a view to a grouped subquery) names a member
//     the query does not also name outside the condition. Cube collects a query's members, and so builds maskedMembers,
//     without the join conditions, and renders a condition from the members' real SQL: a masked member named only there
//     would be compared unmasked (G1 pass 2, S1; D-1.4-e). Named outside as well, it is collected, listed when masked,
//     and refused by the first rule.
// Every other query is returned as it came, so an ordinary query keeps its masked nulls. Fail closed: anything the hook
// cannot read (maskedMembers that is not a list, a member expression of an unknown kind or one it cannot parse, a
// template with a backslash before `${`) is refused too. The refusal names no value. Cube Core is not patched; checkAuth stays undefined (hard rule 3).
const REFUSED_MASKED = 'CubeBI refuses this query: it computes a masked member through an expression';
const REFUSED_MEMBERLESS = 'CubeBI refuses this query: it names no member of a view';
const REFUSED_UNREADABLE = 'CubeBI refuses this query: its members could not be read';
const REFUSED_JOIN = 'CubeBI refuses this query: its join condition names a member the query does not name elsewhere';

class QueryRefused extends Error {}

// ${view.member} references in a template (Cube's member-expression SQL, and the SQL of a PatchMeasure filter).
const TEMPLATE_REF = /\$\{\s*([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)/g;
// Any number of backslashes right before `${`. In the template literal Cube evaluates, `\${` is literal text and `\\${`
// a backslash followed by a reference, so what follows depends on how many there are. The hook does not count them:
// such a template is unreadable and refused (plan 1.4 package 6, carried note 3), in a member expression and in a join
// condition alike.
const ESCAPED_REF = /\\+\$\{/;
function templateRefs(text) {
  if (typeof text !== 'string') throw new QueryRefused(REFUSED_UNREADABLE);
  if (ESCAPED_REF.test(text)) throw new QueryRefused(REFUSED_UNREADABLE);
  const refs = [];
  for (const m of text.matchAll(TEMPLATE_REF)) refs.push(`${m[1]}.${m[2]}`);
  return refs;
}
// The template of a compiled expression as the gateway hands it over: [...cubeParams, "return `<sql>`"].
function compiledTemplate(list) {
  if (!Array.isArray(list) || !list.length) throw new QueryRefused(REFUSED_UNREADABLE);
  return list[list.length - 1];
}

// The members a member expression reads, in either form: parsed ({ expression: … }, what queryRewrite gets) or
// serialized (a JSON string with { cubeName, alias, expr }). null when the item is a plain member name.
function expressionSources(item) {
  let expr;
  if (typeof item === 'string') {
    if (!item.trimStart().startsWith('{')) return null; // a plain member name
    let obj;
    try {
      obj = JSON.parse(item);
    } catch {
      throw new QueryRefused(REFUSED_UNREADABLE);
    }
    expr = obj && obj.expr;
    if (!expr || typeof expr !== 'object') throw new QueryRefused(REFUSED_UNREADABLE);
    if (expr.type === 'SqlFunction') return templateRefs(expr.sql);
    if (expr.type === 'PatchMeasure') {
      if (typeof expr.sourceMeasure !== 'string') throw new QueryRefused(REFUSED_UNREADABLE);
      const filters = Array.isArray(expr.addFilters) ? expr.addFilters : [];
      return [expr.sourceMeasure, ...filters.flatMap((f) => templateRefs(f && f.sql))];
    }
    throw new QueryRefused(REFUSED_UNREADABLE);
  }
  if (item === null || typeof item !== 'object') throw new QueryRefused(REFUSED_UNREADABLE);
  expr = item.expression;
  if (Array.isArray(expr)) return templateRefs(compiledTemplate(expr)); // SqlFunction, not yet evaluated
  if (typeof expr === 'function') throw new QueryRefused(REFUSED_UNREADABLE); // its source cannot be read
  if (expr && expr.type === 'PatchMeasure') {
    if (typeof expr.sourceMeasure !== 'string') throw new QueryRefused(REFUSED_UNREADABLE);
    const filters = Array.isArray(expr.addFilters) ? expr.addFilters : [];
    return [
      expr.sourceMeasure,
      ...filters.flatMap((f) => templateRefs(Array.isArray(f) ? compiledTemplate(f) : f && typeof f.sql === 'string' ? f.sql : undefined)),
    ];
  }
  throw new QueryRefused(REFUSED_UNREADABLE);
}

// read(item, named, maskedNames): one member or member expression. A plain member name is added to `named`; a member
// expression adds its sources, and is refused when one of them is masked. A plain masked member is not refused: Cube
// renders it NULL (an ordinary query keeps its masked nulls).
function readItem(item, named, maskedNames) {
  const sources = expressionSources(item);
  if (sources === null) {
    named.push(item);
    return;
  }
  if (sources.some((s) => maskedNames.has(s))) throw new QueryRefused(REFUSED_MASKED);
  named.push(...sources);
}

// The members of a filter list (member, dimension, and nested and/or), through readItem.
function readFilters(filters, named, maskedNames, depth = 0) {
  if (filters == null) return;
  if (!Array.isArray(filters) || depth > 50) throw new QueryRefused(REFUSED_UNREADABLE);
  for (const f of filters) {
    if (f === null || typeof f !== 'object' || Array.isArray(f)) throw new QueryRefused(REFUSED_UNREADABLE);
    if (f.and != null) readFilters(f.and, named, maskedNames, depth + 1);
    if (f.or != null) readFilters(f.or, named, maskedNames, depth + 1);
    for (const key of ['member', 'dimension']) {
      if (f[key] != null) readItem(f[key], named, maskedNames);
    }
  }
}

function checkQuery(query) {
  if (query === null || typeof query !== 'object' || Array.isArray(query)) throw new QueryRefused(REFUSED_UNREADABLE);
  const masked = query.maskedMembers;
  if (masked != null && !Array.isArray(masked)) throw new QueryRefused(REFUSED_UNREADABLE);
  const maskedNames = new Set(
    (masked || []).map((m) => {
      const name = typeof m === 'string' ? m : m && typeof m.member === 'string' ? m.member : null;
      if (name === null) throw new QueryRefused(REFUSED_UNREADABLE);
      return name;
    }),
  );
  const named = []; // every member the query reads, plain or through an expression
  for (const key of ['measures', 'dimensions', 'segments']) {
    const list = query[key];
    if (list == null) continue;
    if (!Array.isArray(list)) throw new QueryRefused(REFUSED_UNREADABLE);
    for (const item of list) readItem(item, named, maskedNames);
  }
  if (query.timeDimensions != null) {
    if (!Array.isArray(query.timeDimensions)) throw new QueryRefused(REFUSED_UNREADABLE);
    for (const t of query.timeDimensions) {
      if (t === null || typeof t !== 'object' || t.dimension == null) throw new QueryRefused(REFUSED_UNREADABLE);
      readItem(t.dimension, named, maskedNames);
    }
  }
  readFilters(query.filters, named, maskedNames);
  // The members the join conditions name. A condition is not a member of the query's own: it neither counts as one
  // for the member-less rule, nor may it name a member the query does not name elsewhere (Cube would not collect it,
  // so a masked one would not be in maskedMembers and would be rendered from its real SQL).
  const joinNamed = [];
  if (query.subqueryJoins != null) {
    if (!Array.isArray(query.subqueryJoins)) throw new QueryRefused(REFUSED_UNREADABLE);
    for (const join of query.subqueryJoins) {
      if (join === null || typeof join !== 'object' || Array.isArray(join)) throw new QueryRefused(REFUSED_UNREADABLE);
      // A condition is always a member expression (cubesql sends an SqlFunction); a plain name, or none, is unreadable.
      if (join.on == null || expressionSources(join.on) === null) throw new QueryRefused(REFUSED_UNREADABLE);
      readItem(join.on, joinNamed, maskedNames);
    }
  }
  if (!named.length) throw new QueryRefused(REFUSED_MEMBERLESS);
  const namedSet = new Set(named);
  if (joinNamed.some((m) => !namedSet.has(m))) throw new QueryRefused(REFUSED_JOIN);
}

// queryRewrite(query, { securityContext }): the query unchanged, or a refusal (an Error Cube answers as a failed query).
// Anything that goes wrong inside the check is a refusal too, never a pass.
async function queryRewrite(query) {
  try {
    checkQuery(query);
  } catch (e) {
    throw new Error(e instanceof QueryRefused ? e.message : REFUSED_UNREADABLE);
  }
  return query;
}

// api-scopes: begin
// ---- API scopes per role (plan 1.4 package 7, task 1.4.5, ADR 0034) ----------------------------------------------------
// Cube asks contextToApiScopes(securityContext, defaultApiScopes) on every scope check of every scoped route and of
// cubesql's callbacks, with no cache; the scopes it returns are the only ones the request holds (with the hook defined,
// CUBEJS_DEFAULT_API_SCOPES is only handed over as the second argument, and is never used here). The role comes from the
// claim the platform signs into the token, cubebi.role: the role its gate decided for the request's session (D-1.4-k).
// This block is the only place in cube/ that reads that claim: no access policy, model file, contextToGroups or
// queryRewrite reads it, so a role never adds rows or unmasks a member (tests/cube/api-scopes-hook.test.mjs fails on
// the name anywhere outside these two marker comments). Fail closed: no claim, a claim that is not an object, a role
// that is not exactly one of the four names (inherited keys such as __proto__ included), or anything that cannot be
// read, gives no scope, so every scoped route is refused (403 "API scope is missing: <scope>"). It never throws (a throw
// would be Cube's 500) and returns a new list on every call. graphql and jobs are given to no role: the platform forwards
// no route of theirs.
const API_SCOPES_BY_ROLE = Object.freeze(
  Object.assign(Object.create(null), {
    viewer: Object.freeze(['meta', 'data']),
    explorer: Object.freeze(['meta', 'data']),
    developer: Object.freeze(['meta', 'data', 'sql']),
    admin: Object.freeze(['meta', 'data', 'sql']),
  }),
);

function contextToApiScopes(securityContext) {
  try {
    if (typeof securityContext !== 'object' || securityContext === null) return [];
    const claim = securityContext.cubebi;
    if (typeof claim !== 'object' || claim === null || Array.isArray(claim)) return [];
    const role = claim.role;
    if (typeof role !== 'string' || !Object.prototype.hasOwnProperty.call(API_SCOPES_BY_ROLE, role)) return [];
    return [...API_SCOPES_BY_ROLE[role]];
  } catch {
    return [];
  }
}
// api-scopes: end

module.exports = {
  // No custom checkAuth on purpose. Defining one REPLACES Cube's built-in JWT verification
  // (it does not add to it), so a hook that only checks "is a token present" accepts any
  // token. The built-in check verifies the signature against CUBEJS_API_SECRET and puts
  // the token's claims in the security context. scripts/verify.sh tests this.

  // Cube's SQL protocol (the Postgres wire protocol on CUBEJS_PG_SQL_PORT) is closed: nobody signs in to it (task
  // 1.4.10, ADR 0029). This hook refuses every sign-in, and so every `__user` switch, which Cube checks with the same
  // hook. Defining it also keeps Cube's default check out: without a hook and without CUBEJS_SQL_PASSWORD, Cube would
  // generate a password and print it in its log. The port itself stays set inside the container, because the REST
  // routes cubesql, cubesql/params, convert-query and sql-filters run on the same SQL interface; they authenticate
  // with Cube's own JWT check (no checkAuth here, see above) and carry the token's security context.
  checkSqlAuth: async () => {
    throw new Error('The SQL protocol is closed in CubeBI; use the REST API with a token');
  },

  // Access policies with `group:` match against these. Groups arrive in the JWT as
  // cubeCloud.groups (minted by the platform). Without this hook only `group: "*"` matches.
  contextToGroups: ({ securityContext }) => {
    const groups = securityContext?.cubeCloud?.groups;
    return Array.isArray(groups) ? groups : [];
  },

  // Refuses a query that reads a masked member through a member expression, one that names no member, and one whose
  // join condition names a member the query does not name elsewhere (above).
  queryRewrite,

  // The API scopes of the request, from the role in its token (above, between the api-scopes markers).
  contextToApiScopes,

  logger,
};
