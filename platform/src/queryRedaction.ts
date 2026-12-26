// Match the query size limit and omission envelope used by the Cube logger.
const QUERY_LIMIT_BYTES = 8192;

// Three lists at these limits, including JSON punctuation and the envelope, fit in 8192 bytes.
const MAX_MEMBERS = 16;
const MAX_MEMBER_LENGTH = 128;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isMember(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_MEMBER_LENGTH &&
    /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/.test(value)
  );
}

/** Build a fresh summary even for an upstream omission. Its contents are caller-controlled too. */
function summarize(query: unknown, fromPlaceholder = false): Record<string, string[] | number> {
  if (Array.isArray(query)) return { queryCount: query.length };
  const summary: Record<string, string[] | number> = {};
  if (!isObject(query)) return summary;

  for (const key of ['measures', 'dimensions', 'segments']) {
    const list = query[key];
    if (!Array.isArray(list)) continue;
    const members = list.slice(0, MAX_MEMBERS).filter(isMember);
    if (members.length) summary[key] = members;
  }
  // Count top-level clauses without descending into predicates, values or date ranges.
  for (const key of ['filters', 'timeDimensions']) {
    const clauses = query[key];
    if (Array.isArray(clauses)) summary[key] = clauses.length;
    else if (fromPlaceholder && typeof clauses === 'number' && Number.isSafeInteger(clauses) && clauses >= 0) {
      summary[key] = clauses;
    }
  }
  return summary;
}

/** Only the new summary is sent to Postgres. Keep the existing per-record failure for unserialisable queries. */
export function redactedQueryJson(query: unknown): string | null {
  if (query == null) return null;
  if (isObject(query) && query.omitted === true && query.reason === 'too deep') {
    return JSON.stringify({ omitted: true, reason: 'too deep' });
  }
  const bytes = Buffer.byteLength(JSON.stringify(query));
  if (
    isObject(query) &&
    query.omitted === true &&
    query.reason === 'too large' &&
    query.limit_bytes === QUERY_LIMIT_BYTES &&
    typeof query.bytes === 'number' &&
    Number.isSafeInteger(query.bytes) &&
    query.bytes > QUERY_LIMIT_BYTES
  ) {
    return omittedQuery(query.bytes, summarize(query.summary, true));
  }
  const summary = summarize(query);
  return bytes > QUERY_LIMIT_BYTES ? omittedQuery(bytes, summary) : JSON.stringify(summary);
}

function omittedQuery(bytes: number, summary: Record<string, string[] | number>): string {
  return JSON.stringify({ omitted: true, reason: 'too large', bytes, limit_bytes: QUERY_LIMIT_BYTES, summary });
}

/** Retain only the presence of SQL or an error, regardless of the supplied type. */
export function redactedText(value: unknown): string | null {
  return value == null ? null : '[redacted]';
}
