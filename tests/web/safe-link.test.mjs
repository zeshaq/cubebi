import { test } from 'node:test';
import assert from 'node:assert/strict';

const MODULE = new URL('../../web/client/src/components/interaction/safeLink.js', import.meta.url).href;
const { safeLink } = await import(MODULE);

test('valid absolute https URLs return their canonical href', () => {
  const cases = [
    ['https://example.com', 'https://example.com/'],
    ['HTTPS://EXAMPLE.COM/Path?Q=1#Frag', 'https://example.com/Path?Q=1#Frag'],
    ['https://example.com:443/a', 'https://example.com/a'],
    ['https://example.com:8443/a', 'https://example.com:8443/a'],
    ['https://sub.example.co.uk/path?x=1&y=2#z', 'https://sub.example.co.uk/path?x=1&y=2#z'],
    ['https://localhost:8443/a', 'https://localhost:8443/a'],
    ['https://127.0.0.1/a', 'https://127.0.0.1/a'],
    ['https://[::1]/a', 'https://[::1]/a'],
    ['https://[2001:DB8::1]/a', 'https://[2001:db8::1]/a'],
    ['https://example.com/a%20b', 'https://example.com/a%20b'],
  ];
  for (const [input, expected] of cases) assert.equal(safeLink(input), expected, input);
});

test('a URL of exactly 2048 characters is allowed, one longer is not', () => {
  const prefix = 'https://example.com/';
  const atLimit = prefix + 'a'.repeat(2048 - prefix.length);
  const overLimit = prefix + 'a'.repeat(2049 - prefix.length);
  assert.equal(atLimit.length, 2048);
  assert.equal(safeLink(atLimit), atLimit);
  assert.equal(overLimit.length, 2049);
  assert.equal(safeLink(overLimit), null);
});

test('bad schemes and non-absolute values are refused', () => {
  const bad = [
    'http://example.com/',
    'HTTP://example.com/',
    'https:example.com',
    'https:/example.com',
    'https:///example.com',
    '//example.com/',
    '/relative/path',
    'relative/path',
    'example.com',
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'ftp://example.com/',
    'file:///etc/passwd',
    'mailto:user@example.com',
    'tel:+1234567890',
    ' https://example.com/',
    'https://example.com/ ',
    '',
  ];
  for (const input of bad) assert.equal(safeLink(input), null, input);
  for (const input of [null, undefined, 123, true, {}, [], new URL('https://example.com/')]) {
    assert.equal(safeLink(input), null, String(input));
  }
});

test('credentials are refused', () => {
  const bad = [
    'https://user@example.com/',
    'https://user:pass@example.com/',
    'https://:pass@example.com/',
    'https://@example.com/',
    'https://user:pass@example.com:8443/a',
  ];
  for (const input of bad) assert.equal(safeLink(input), null, input);
});

test('whitespace, control characters and backslashes are refused', () => {
  const bad = [
    'https://exa mple.com/',
    'https://example.com/a b',
    'https://example.com/\ta',
    'https://example.com/\na',
    'https://example.com/\ra',
    'https://example.com/\u0001a',
    'https://example.com/\u007Fa',
    'https://example.com/\u00A0a',
    'https:\\example.com/',
    'https://example.com\\@evil.com/',
    'https://example.com\\evil',
  ];
  for (const input of bad) assert.equal(safeLink(input), null, JSON.stringify(input));
});

test('invalid hosts are refused', () => {
  const bad = [
    'https://',
    'https://:8443/',
    'https://.example.com/',
    'https://example..com/',
    'https://example.com./',
    'https://-example.com/',
    'https://example-.com/',
    'https://exa_mple.com/',
    'https://%65xample.com/',
    'https://exa%mple.com/',
    'https://256.256.256.256/',
    'https://1.2.3.256/',
    'https://[::1/',
    'https://[not-ip]/',
    'https://example.com:99999/',
    'https://example.com:abc/',
    `https://${'a'.repeat(64)}.com/`,
    `https://${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.com/`,
  ];
  for (const input of bad) assert.equal(safeLink(input), null, input);
});
