// The log of the sign-in routes and the session middleware (plan 1.3 rule 3; gate P pass 7 S3). Every line they write
// goes through writeAuthLog, and only a line that matches one of the fixed patterns below is written; any other line
// is replaced by a fixed one. So no secret, token, code, cookie, URL, request header or error message can reach the
// log from these paths, whatever an error holds: the dynamic part of a line is a code that is either from a fixed list
// or an OAuth error value that matches ^[a-z_]{1,40}$ (src/oidc.ts, logCode), or a database error code
// (src/sessionStore.ts, failureCode). The one line that names a person is the claim rules' warning (plan 1.4 package
// 1, src/cubeIdentity.ts): it carries the subject only, and only one of word characters and dashes, at most 64. An audit
// record that could not be written after the fact (plan 1.7 package 1, src/audit.ts) is logged by its code only: a
// database error code, record_refused or not_stored (G1 pass 1 S1: an insert that stored no row). The unit tests check
// every line written on every error path against this list, with hostile input.

/** The patterns every line must match. */
export const AUTH_LOG_PATTERNS: readonly RegExp[] = [
  /^directory failed: (timeout|network|token_refused|forbidden|bad_answer)$/,
  /^session check ok$/,
  /^session check ended: [a-z_]{1,40}$/,
  /^session check failed: [a-z_]{1,40}$/,
  /^sign-out revocation ok$/,
  /^sign-out revocation failed: [a-z_]{1,40}$/,
  /^sign-out revocation skipped: unreadable$/,
  /^sign-in failed: (state|expired|denied|failed)( \([a-z_]{1,40}\))?$/,
  /^sign-in retried: auth_time$/,
  /^session store failed: [A-Za-z0-9_]{1,32}$/,
  /^cube identity: groups claim (missing|malformed), no groups \((subject [A-Za-z0-9_-]{1,64}|subject not shown)\)$/,
  /^audit write failed: [A-Za-z0-9_]{1,32}$/,
];

/** What is written instead of a line that matches no pattern. */
export const WITHHELD_LINE = 'auth log: a line was withheld';

/** Whether a line may be written. */
export function isAllowedAuthLine(line: string): boolean {
  return AUTH_LOG_PATTERNS.some((p) => p.test(line));
}

/** Where the lines go (one per call); the unit tests pass their own. */
export type AuthLogSink = (line: string) => void;

/** The container log: one line per call on stderr. */
export const consoleSink: AuthLogSink = (line) => console.error(line);

/** Writes a line through the sink if it matches a pattern, else the fixed withheld line. */
export function writeAuthLog(sink: AuthLogSink, line: string): void {
  sink(isAllowedAuthLine(line) ? line : WITHHELD_LINE);
}
