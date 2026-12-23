import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appearance, cellLooks } from '../../web/client/src/components/table/look.js';
import { tableOptions } from '../../web/client/src/components/table/options.js';
import { readOutsideLink } from '../../web/client/src/components/table/outsideLink.js';

test('member rules and bars use all loaded values across pivot headings and pages', () => {
  const member = 'sales.net';
  const options = tableOptions({
    v: 1, columns: [{ member, show: 'bar' }], rules: [
      { member, kind: 'scale' },
      { member, kind: 'compare', operator: 'lt', value: 0, tone: 'bad' },
      { member, kind: 'compare', operator: 'lt', value: 10, tone: 'warn' },
    ],
  });
  const field = { key: member, member, type: 'number', measure: true };
  const columns = ['North', 'South'].map(heading => ({ ...field, heading }));
  const raw = ['-5', null, '10', '15'].map(value => ({ [member]: value }));
  const looks = cellLooks({ options, columns, raw });
  assert.equal(looks.size, 1);
  const look = looks.get(member);
  const negative = appearance(look, '-5');
  assert.equal(negative.tone, 'bad');
  assert.equal(negative.step, 0);
  assert.equal(negative.bar.start, 0);
  assert.equal(negative.bar.width, 25);
  const peak = appearance(look, '15');
  assert.equal(peak.bar.start, 25);
  assert.equal(peak.bar.width, 75);
  assert.equal(peak.step, 5);
  assert.deepEqual(appearance(look, null), {});
});

test('outside links require canonical HTTPS and an exact allowed host and port', () => {
  const address = 'https://example.com/path?q=4';
  assert.equal(readOutsideLink(address), null);
  assert.equal(readOutsideLink(address, []), null);
  assert.equal(readOutsideLink(address, ['example.com']), address);
  for (const value of [
    'http://example.com', 'https://x.example.com', 'https://example.com.evil',
    'https://example.com:8443', 'https://a@example.com', 'https://example.com/\\',
    'https://example.com/' + 'ñ'.repeat(600), 'data:text/html,hi', '/relative',
    'javascript:void(0)', null,
  ]) assert.equal(readOutsideLink(value, ['example.com']), null);
});
