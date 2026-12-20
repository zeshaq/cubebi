// The security page's references to code (plan 1.7 package 2; carried from the review of plan 1.4 package 8): every
// `file:line` in docs/guide/security.md names a line that still holds the text the page's claim rests on, so that a change
// which moves the line fails here until the page and tests/web/security-refs.json are changed together.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'
//
// A reference is a `path:NN` in backticks, or a `:NN` that takes the path of the reference before it in the same table
// cell. A path with a * is held against every file it matches. A host with its port (`127.0.0.1:18450`) has the same form
// and is none: those are listed in the fixture (notReferences). Page and fixture are compared both ways.
//
// When a line moved: give the page the new number and the fixture the new key, and read the row: the text must be what its
// claim rests on, not whatever stands on the line now.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const fixture = JSON.parse(readFileSync(new URL('tests/web/security-refs.json', root), 'utf8'));

/** The references of a page's text, the other tokens of the form, and what cannot be read as either. */
export function readPage(text, notReferences) {
  const references = new Set();
  const others = new Set();
  const unreadable = [];
  text.split('\n').forEach((line, i) => {
    for (const cell of line.split('|')) {
      let path = null;
      for (const [, token] of cell.matchAll(/`([^`]*)`/g)) {
        const m = /^([^\s:]*):(\d+)$/.exec(token);
        if (!m) {
          // A range or a list of lines would otherwise be passed over without a word.
          if (/^(?:[\w./*-]*[./][\w*-]+)?:\d+[-,:]/.test(token)) unreadable.push(`line ${i + 1}: ${token}`);
          continue;
        }
        if (notReferences.includes(token)) others.add(token);
        else if (m[1]) {
          path = m[1];
          references.add(token);
        } else if (path) references.add(`${path}${token}`);
        else unreadable.push(`line ${i + 1}: ${token} follows no reference in its cell`);
      }
    }
  });
  return { references: [...references].sort(), others: [...others].sort(), unreadable };
}

/** The files a path names: itself, or those a * in its last part matches. */
function files(path) {
  const at = path.lastIndexOf('/') + 1;
  const name = path.slice(at);
  if (!name.includes('*')) return [path];
  const pattern = new RegExp(`^${name.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
  return readdirSync(new URL(path.slice(0, at), root)).filter((f) => pattern.test(f)).sort().map((f) => path.slice(0, at) + f);
}

/** What is wrong with a reference and its text: one line for each file it fails in. */
function wrong(reference, text) {
  const at = reference.lastIndexOf(':');
  const number = Number(reference.slice(at + 1));
  const named = files(reference.slice(0, at));
  if (!named.length) return [`${reference}: no such file`];
  return named.flatMap((file) => {
    let lines;
    try {
      lines = readFileSync(new URL(file, root), 'utf8').split('\n');
    } catch {
      return [`${reference}: ${file} cannot be read`];
    }
    if ((lines[number - 1] ?? '').includes(text)) return [];
    const now = lines.flatMap((l, i) => (l.includes(text) ? [i + 1] : []));
    return [`${reference}: line ${number} of ${file} does not hold ${JSON.stringify(text)} (${now.length ? `it is on line ${now.join(', ')}` : 'no line does'})`];
  });
}

const page = readPage(readFileSync(new URL('docs/guide/security.md', root), 'utf8'), fixture.notReferences);

test('the page and the fixture name the same references, and every token of the form is read', () => {
  assert.deepEqual(page.unreadable, []);
  assert.ok(page.references.length > 0, 'the page holds no reference');
  assert.deepEqual(page.references, Object.keys(fixture.references).sort());
  assert.deepEqual(page.others, [...fixture.notReferences].sort());
});

test('every referenced line holds its text', () => {
  for (const [reference, text] of Object.entries(fixture.references)) {
    assert.ok(typeof text === 'string' && text.trim().length >= 8, `${reference}: its text is too short to prove anything`);
  }
  assert.deepEqual(Object.entries(fixture.references).flatMap(([reference, text]) => wrong(reference, text)), []);
});

test('the check itself: a moved line, a missing file, a lone or ranged number and an unlisted host are found', () => {
  const [reference, text] = Object.entries(fixture.references).find(([r]) => !r.includes('*'));
  const at = reference.lastIndexOf(':');
  assert.equal(wrong(reference, text).length, 0);
  assert.equal(wrong(`${reference.slice(0, at)}:${Number(reference.slice(at + 1)) + 1}`, text).length, 1);
  assert.equal(wrong(`${reference.slice(0, at)}:999999`, text).length, 1);
  assert.equal(wrong('platform/src/no-such-file.ts:1', text).length, 1);
  assert.equal(wrong('platform/src/no-such-*.ts:1', text).length, 1);
  const read = readPage('| `a/b.ts:3`, `:4` | `:5` | `a/b.ts:6-9` | `h.example:80` | `1.2.3.4:81` |', ['1.2.3.4:81']);
  assert.deepEqual(read, {
    references: ['a/b.ts:3', 'a/b.ts:4', 'h.example:80'],
    others: ['1.2.3.4:81'],
    unreadable: ['line 1: :5 follows no reference in its cell', 'line 1: a/b.ts:6-9'],
  });
});
