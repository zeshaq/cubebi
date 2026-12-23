import { HttpError } from './errors.js';
import { instant } from './routes/auditLog.js';

// Match the name we display, even when a person has changed their username.
export const queryUsername = `(SELECT a.actor_name FROM audit_log a WHERE a.actor_sub = q.user_sub AND a.action = 'sign-in'
                                ORDER BY a.at DESC, a.id DESC LIMIT 1)`;

function invalid(): never {
  throw new HttpError(400, 'Bad query history filter');
}

/** All user input is bound. The existing $1 limit stays first, including on a detail lookup. */
export function queryFilters(raw: Readonly<Record<string, unknown>>, params: unknown[]): string {
  const clauses: string[] = [];
  const bind = (value: unknown) => '$' + params.push(value);
  const text = (key: string, max: number) => {
    const value = raw[key];
    if (value === undefined) return;
    if (typeof value !== 'string' || !value || value.includes('\0') || Array.from(value).length > max) invalid();
    return value;
  };
  const duration = (key: string) => {
    const value = text(key, 10);
    if (value === undefined) return;
    if (!/^\d+$/.test(value) || Number(value) > 2147483647) invalid();
    return Number(value);
  };

  if (raw.status === 'success' || raw.status === 'error') clauses.push('q.status = ' + bind(raw.status));
  else if (raw.status !== undefined) invalid();
  const id = text('id', 19);
  if (id !== undefined) {
    if (!/^[1-9]\d*$/.test(id) || BigInt(id) > 9223372036854775807n) invalid();
    clauses.push('q.id = ' + bind(id));
  }
  const user = text('user', 255);
  if (user !== undefined) {
    const value = bind(user);
    clauses.push(`(q.user_sub = ${value} OR ${queryUsername} = ${value})`);
  }
  const api = text('api', 64);
  if (api !== undefined) clauses.push(api === 'missing' ? 'q.api_type IS NULL' : 'q.api_type = ' + bind(api));
  const min = duration('minMs');
  const max = duration('maxMs');
  if (min !== undefined && max !== undefined && min > max) invalid();
  if (min !== undefined) clauses.push('q.duration_ms >= ' + bind(min));
  if (max !== undefined) clauses.push('q.duration_ms <= ' + bind(max));
  const start = text('from', 32);
  const end = text('to', 32);
  const from = start && instant(start);
  const to = end && instant(end);
  if (from && to && from >= to) invalid();
  if (from) clauses.push('q.at >= ' + bind(from));
  if (to) clauses.push('q.at < ' + bind(to));
  return clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
}
