// The allow-list of the sign-in log (src/authLog.ts; gate P pass 7 S3).
import { describe, expect, it } from 'vitest';
import { AUTH_LOG_PATTERNS, isAllowedAuthLine, WITHHELD_LINE, writeAuthLog } from '../src/authLog.js';

describe('writeAuthLog', () => {
  it('writes the lines of the fixed set', () => {
    const ok = [
      'directory failed: bad_answer',
      'session check ok',
      'session check ended: invalid_grant',
      'session check failed: timeout',
      'sign-out revocation ok',
      'sign-out revocation failed: timeout',
      'sign-out revocation skipped: unreadable',
      'sign-in failed: state',
      'sign-in failed: denied (access_denied)',
      'sign-in retried: auth_time',
      'session store failed: 57P01',
      'cube identity: groups claim missing, no groups (subject 0f8c2a4e-made-up-sub)',
      'cube identity: groups claim malformed, no groups (subject not shown)',
      'audit write failed: 23514',
      'audit write failed: record_refused',
    ];
    const out: string[] = [];
    for (const l of ok) writeAuthLog((x) => out.push(x), l);
    expect(out).toEqual(ok);
    expect(AUTH_LOG_PATTERNS.length).toBe(12);
  });

  it.each([
    'session check ok\nsession check ok',
    'session check ended: Invalid_Grant',
    `session check failed: ${'x'.repeat(41)}`,
    'sign-in failed: other',
    'sign-in failed: state (x y)',
    'sign-in failed: failed (made-up eyJhbGciOiJIUzI1NiJ9.e30.x)',
    'session store failed: made up message',
    'Configuration error: postgres://bi_app:made-up@db/bi_app',
    '',
    ' session check ok',
    'cube identity: groups claim missing, no groups (subject alice@example.invalid)',
    `cube identity: groups claim missing, no groups (subject ${'a'.repeat(65)})`,
    'cube identity: groups claim odd, no groups (subject made-up)',
    'cube identity: groups claim missing, no groups (subject made up)',
    'cube identity: groups claim malformed, no groups ()',
    'audit write failed: new row for relation "audit_log" violates check constraint',
    `audit write failed: ${'x'.repeat(33)}`,
    'audit write failed: 23514 (made-up-sub)',
  ])('withholds %j', (line) => {
    expect(isAllowedAuthLine(line)).toBe(false);
    const out: string[] = [];
    writeAuthLog((x) => out.push(x), line);
    expect(out).toEqual([WITHHELD_LINE]);
  });
});
