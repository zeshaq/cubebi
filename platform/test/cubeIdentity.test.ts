// The claim rules and the token for Cube (src/cubeIdentity.ts; plan 1.4 package 1, its unit acceptance list): each case
// on the raw claim as an ID token carries it, and the payload of the token signed for Cube.
import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import {
  CUBE_TOKEN_LIFETIME_SECONDS,
  countryFromClaim,
  cubeIdentity,
  cubeTokenPayload,
  groupsFromClaim,
  groupsWarningLine,
  signCubeToken,
  type GroupsProblem,
} from '../src/cubeIdentity.js';
import { isAllowedAuthLine } from '../src/authLog.js';
import { ROLE_ORDER } from '../src/roles.js';

const SECRET = 'made-up-cube-secret-for-unit-tests-only-0123456789';

describe('the groups claim (fail closed)', () => {
  it.each<[string, unknown, string[], GroupsProblem | null]>([
    ['normal', ['finance'], ['finance'], null],
    ['two groups, sorted', ['sales', 'finance'], ['finance', 'sales'], null],
    ['a leading slash is dropped', ['/finance'], ['finance'], null],
    ['duplicates dropped, also after the slash', ['finance', '/finance', 'finance'], ['finance'], null],
    [
      'only one leading slash is dropped (a full path keeps its inner slashes)',
      ['/parent/finance'],
      ['parent/finance'],
      null,
    ],
    ['an empty list', [], [], null],
    ['missing', undefined, [], 'missing'],
    ['null', null, [], 'malformed'],
    ['a string, not a list', 'finance', [], 'malformed'],
    ['an empty string', '', [], 'malformed'],
    ['a number', 7, [], 'malformed'],
    ['an object', { finance: true }, [], 'malformed'],
    ['["finance", 7]: an empty list, not the strings that remain', ['finance', 7], [], 'malformed'],
    ['a null entry', ['finance', null], [], 'malformed'],
    ['a nested list', ['finance', ['all-countries']], [], 'malformed'],
    ['an empty entry', ['finance', ''], [], 'malformed'],
    ['an entry that is only a slash', ['finance', '/'], [], 'malformed'],
  ])('%s', (_label, raw, groups, problem) => {
    expect(groupsFromClaim(raw)).toEqual({ groups, problem });
  });

  it('does not change the list it was given', () => {
    const raw = ['sales', '/finance'];
    groupsFromClaim(raw);
    expect(raw).toEqual(['sales', '/finance']);
  });
});

describe('the country claim (one non-empty string, else left out)', () => {
  it.each<[string, unknown, string | null]>([
    ['normal', 'United Arab Emirates', 'United Arab Emirates'],
    ['an empty string', '', null],
    ['missing', undefined, null],
    ['null', null, null],
    ['two countries', ['France', 'Germany'], null],
    ['a one-entry list', ['France'], null],
    ['a number', 7, null],
    ['an object', { name: 'France' }, null],
  ])('%s', (_label, raw, country) => {
    expect(countryFromClaim(raw)).toBe(country);
  });
});

describe('cubeIdentity', () => {
  it('reads groups and country from raw claims, and reports a groups problem once', () => {
    const problems: GroupsProblem[] = [];
    expect(cubeIdentity({ groups: ['/finance'], country: 'France' }, (p) => problems.push(p))).toEqual({
      groups: ['finance'],
      country: 'France',
    });
    expect(problems).toEqual([]);
    expect(cubeIdentity({ groups: ['finance', 7], country: ['France'] }, (p) => problems.push(p))).toEqual({
      groups: [],
      country: null,
    });
    expect(cubeIdentity({ country: 'France' }, (p) => problems.push(p))).toEqual({ groups: [], country: 'France' });
    expect(problems).toEqual(['malformed', 'missing']);
  });

  it.each([null, undefined, 'claims', 7, ['finance']])('holds no claim for %j', (raw) => {
    expect(cubeIdentity(raw)).toEqual({ groups: [], country: null });
  });

  it('reads nothing but the groups and country claims', () => {
    expect(
      cubeIdentity({ groups: ['finance'], roles: ['admin'], name: 'Alice', email: 'a@example.invalid', cubeCloud: {} }),
    ).toEqual({ groups: ['finance'], country: null });
  });
});

describe('the warning line', () => {
  it('names the subject only, and only one fit for the log', () => {
    expect(groupsWarningLine('0f8c2a4e-1b2c-4d5e-8f90-123456789abc', 'missing')).toBe(
      'cube identity: groups claim missing, no groups (subject 0f8c2a4e-1b2c-4d5e-8f90-123456789abc)',
    );
    for (const sub of ['alice@example.invalid', 'a b', 'x'.repeat(65), '', 7, 'a\nsession check ok']) {
      expect(groupsWarningLine(sub, 'malformed')).toBe(
        'cube identity: groups claim malformed, no groups (subject not shown)',
      );
    }
    expect(isAllowedAuthLine(groupsWarningLine('made-up-sub', 'missing'))).toBe(true);
    expect(isAllowedAuthLine(groupsWarningLine('a b', 'malformed'))).toBe(true);
  });
});

describe('the token for Cube', () => {
  const NOW = 1_800_000_000;

  it('carries exactly sub, cubeCloud.groups, cubeCloud.userAttributes, cubebi.role, iat and exp, for five minutes', () => {
    const token = signCubeToken(
      SECRET,
      cubeTokenPayload('made-up-sub', { groups: ['finance'], country: 'France' }, 'explorer', NOW),
    );
    const header = jwt.decode(token, { complete: true })?.header;
    expect(header).toEqual({ alg: 'HS256', typ: 'JWT' });
    const claims = jwt.verify(token, SECRET, { algorithms: ['HS256'], clockTimestamp: NOW }) as jwt.JwtPayload;
    expect(claims).toEqual({
      sub: 'made-up-sub',
      cubeCloud: { groups: ['finance'], userAttributes: { country: 'France' } },
      cubebi: { role: 'explorer' },
      iat: NOW,
      exp: NOW + 300,
    });
    expect(Object.keys(claims).sort()).toEqual(['cubeCloud', 'cubebi', 'exp', 'iat', 'sub']);
    expect(Object.keys(claims.cubebi as object)).toEqual(['role']);
    expect(CUBE_TOKEN_LIFETIME_SECONDS).toBe(300);
    expect(() => jwt.verify(token, 'another-made-up-secret', { clockTimestamp: NOW })).toThrow();
    expect(() => jwt.verify(token, SECRET, { clockTimestamp: NOW + 300 })).toThrow(/expired/);
  });

  it('without a country, userAttributes is empty; without groups, the list is empty', () => {
    expect(cubeTokenPayload('made-up-sub', { groups: [], country: null }, 'viewer', NOW)).toEqual({
      sub: 'made-up-sub',
      cubeCloud: { groups: [], userAttributes: {} },
      cubebi: { role: 'viewer' },
      iat: NOW,
      exp: NOW + 300,
    });
  });

  it('carries the role it is given, each of the four, under cubebi and never under cubeCloud', () => {
    for (const role of ROLE_ORDER) {
      const payload = cubeTokenPayload('made-up-sub', { groups: ['finance'], country: 'France' }, role, NOW);
      expect(payload.cubebi).toEqual({ role });
      expect(Object.keys(payload.cubeCloud).sort()).toEqual(['groups', 'userAttributes']);
      expect(payload.cubeCloud.userAttributes).toEqual({ country: 'France' });
      const claims = jwt.verify(signCubeToken(SECRET, payload), SECRET, { clockTimestamp: NOW }) as jwt.JwtPayload;
      expect(claims.cubebi).toEqual({ role });
    }
  });

  it('holds no name or e-mail address, whatever the claims held', () => {
    const raw = {
      groups: ['finance'],
      country: 'France',
      name: 'Alice Madeup',
      email: 'alice@example.invalid',
      preferred_username: 'made-up-alice',
    };
    const token = signCubeToken(SECRET, cubeTokenPayload('made-up-sub', cubeIdentity(raw), 'admin', NOW));
    const text = Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8');
    for (const word of ['Alice', 'alice', 'example.invalid', 'name', 'email', 'username']) {
      expect(text).not.toContain(word);
    }
  });
});
