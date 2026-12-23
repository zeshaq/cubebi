// Content permissions decide which report can be opened. Cube still sees only the viewer's data identity.
// tests/api/content-data.mjs exercises real grants, the proxy and Cube together on a copy.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cubeTokenFor } from '../src/cubeProxy.js';

describe('content grants and the Cube identity', () => {
  it('signs the same token with and without content grants, but a different one with different data groups', () => {
    const claims = { groups: ['regional'], country: 'Germany', roles: ['developer'] };
    const session = { userSub: 'recipient', claims };
    const token = (row: typeof session) => cubeTokenFor(row, 'developer', 'test signing key', 1_000_000);
    const grants = [
      { principal_type: 'user', principal: session.userSub, level: 'full' },
      { principal_type: 'group', principal: 'finance', level: 'edit' },
      { principal_type: 'group', principal: 'all-countries', level: 'view' },
    ];
    const shared = { ...session, grants, claims: { ...claims, grants } };
    expect(token(shared)).toBe(token(session));
    expect(token({ ...session, claims: { ...claims, groups: ['finance'] } })).not.toBe(token(session));
  });

  it('keeps direct content access imports out of the proxy and signing code', () => {
    for (const file of ['cubeProxy.ts', 'cubeIdentity.ts']) {
      const source = readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');
      expect(source, file).not.toMatch(/['"][^'"]*\/contentAccess(?:\.[jt]s)?['"]/);
    }
  });

  it('keeps grant tables and claims out of Cube and its model', () => {
    const cube = join(import.meta.dirname, '../../cube');
    for (const file of readdirSync(cube, { recursive: true, withFileTypes: true })) {
      if (!file.isFile()) continue;
      const path = join(file.parentPath, file.name);
      const code = readFileSync(path, 'utf8').replace(/^\s*#.*$/gm, '');
      expect(code, path).not.toMatch(/contentAccess|(?:^|[^a-z])grants?(?:$|[^a-z])/i);
    }
  });
});
