// catalogueUrl (web/client/src/components/catalogue.js): the build-time DataMesh catalogue URL. Node's built-in
// test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogueUrl } from '../../web/client/src/components/catalogue.js';

test('valid absolute https URLs return their canonical href', () => {
  const cases = [
    ['https://catalogue.datamesh.example', 'https://catalogue.datamesh.example/'],
    ['HTTPS://CATALOGUE.DATAMESH.EXAMPLE/Catalogue?Q=1#Frag', 'https://catalogue.datamesh.example/Catalogue?Q=1#Frag'],
    ['https://catalogue.example:443/a', 'https://catalogue.example/a'],
    ['https://catalogue.example:8443/a', 'https://catalogue.example:8443/a'],
    ['https://sub.catalogue.example.co.uk/path?x=1&y=2#z', 'https://sub.catalogue.example.co.uk/path?x=1&y=2#z'],
    ['https://localhost:8443/catalogue', 'https://localhost:8443/catalogue'],
    ['https://127.0.0.1/catalogue', 'https://127.0.0.1/catalogue'],
    ['https://[::1]/catalogue', 'https://[::1]/catalogue'],
    ['https://[2001:DB8::1]/catalogue', 'https://[2001:db8::1]/catalogue'],
    ['https://catalogue.example/a%20b', 'https://catalogue.example/a%20b'],
  ];
  for (const [input, expected] of cases) assert.equal(catalogueUrl(input), expected, input);
});

test('non-strings and empty values are refused', () => {
  for (const input of [null, undefined, 123, true, {}, [], '', new URL('https://catalogue.example/')]) {
    assert.equal(catalogueUrl(input), null, String(input));
  }
});

test('bad schemes and non-absolute values are refused', () => {
  const bad = [
    'http://catalogue.example/',
    'HTTP://catalogue.example/',
    'https:catalogue.example',
    'https:/catalogue.example',
    'https:///catalogue.example',
    '//catalogue.example/',
    '/catalogue',
    'catalogue',
    'catalogue.example',
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'ftp://catalogue.example/',
    'file:///etc/passwd',
    'mailto:user@catalogue.example',
  ];
  for (const input of bad) assert.equal(catalogueUrl(input), null, input);
});

test('credentials are refused', () => {
  const bad = [
    'https://user@catalogue.example/',
    'https://user:pass@catalogue.example/',
    'https://:pass@catalogue.example/',
    'https://@catalogue.example/',
    'https://user:pass@catalogue.example:8443/catalogue',
  ];
  for (const input of bad) assert.equal(catalogueUrl(input), null, input);
});

test('whitespace, control characters and backslashes are refused', () => {
  const bad = [
    'https://cata logue.example/',
    'https://catalogue.example/a b',
    ' https://catalogue.example/',
    'https://catalogue.example/ ',
    'https://catalogue.example/\ta',
    'https://catalogue.example/\na',
    'https://catalogue.example/\ra',
    'https://catalogue.example/\u0000a',
    'https://catalogue.example/\u001Fa',
    'https://catalogue.example/\u007Fa',
    'https://catalogue.example/\u0085a',
    'https://catalogue.example/\u00A0a',
    'https:\\catalogue.example/',
    'https://catalogue.example\\@evil.example/',
    'https://catalogue.example\\evil',
    'https://catalogue.example/a\\b',
  ];
  for (const input of bad) assert.equal(catalogueUrl(input), null, JSON.stringify(input));
});

test('invalid hosts are refused', () => {
  const bad = [
    'https://',
    'https://:8443/',
    'https://.catalogue.example/',
    'https://catalogue..example/',
    'https://catalogue.example./',
    'https://-catalogue.example/',
    'https://catalogue-.example/',
    'https://cata_logue.example/',
    'https://%63atalogue.example/',
    'https://cata%log.example/',
    'https://256.256.256.256/',
    'https://1.2.3.256/',
    'https://[::1/',
    'https://[not-ip]/',
    'https://catalogue.example:99999/',
    'https://catalogue.example:abc/',
    `https://${'a'.repeat(64)}.example/`,
    `https://${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.example/`,
  ];
  for (const input of bad) assert.equal(catalogueUrl(input), null, input);
});
