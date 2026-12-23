import { describe, expect, it } from 'vitest';
import { allowedRead } from '../src/routes/downloads.js';

describe('internal renderer read bridge', () => {
  const object = '/api/dashboards/1';
  it('allows the current object and the data reads used by the printed page', () => {
    for (const path of ['/api/me', object, '/cubejs-api/v1/meta', '/cubejs-api/v1/load?query=%7B%7D'])
      expect(allowedRead(object, path, 'GET')).toBe(true);
    for (const path of ['load', 'sql-filters', 'cubesql'])
      expect(allowedRead(object, '/cubejs-api/v1/' + path, 'POST')).toBe(true);
  });

  it('blocks other objects, routes, mutations, destinations and extended metadata', () => {
    for (const path of [
      '/api/reports/1',
      '/api/dashboards/2',
      object + '?draft=1',
      object + '/draft',
      '/api/auth/logout',
      '//example.org/',
      'file:///etc/passwd',
      '/cubejs-api/v1/meta?extended',
      '/cubejs-api/v1/load/../sql',
      '/cubejs-api/v1/load#other',
    ]) {
      expect(allowedRead(object, path, 'GET')).toBe(false);
      expect(allowedRead(object, path, 'POST')).toBe(false);
    }
    expect(allowedRead(object, object, 'POST')).toBe(false);
    expect(allowedRead(object, '/cubejs-api/v1/load', 'DELETE')).toBe(false);
  });
});
