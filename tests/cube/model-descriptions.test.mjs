// Tests of the texts of the data model without Cube (plan 3.2 package 1, task 3.5.5): every view, and every member a view
// shows, says what it means.
//
// THE RULE for whoever writes the next text:
//   - `description` is one sentence for people: Explore and the Data model page show it.
//   - `meta.ai_context` is what a model needs besides: what the member is not, its values, which member to prefer.
//   - Both go to EVERYONE who may query the view, whatever their country and groups, and to the AI model. So neither names
//     a value that a restricted person must not learn (a customer, a country, a figure), nor says who may see what.
//   - No brace and no backslash: Cube compiles every text of the model as a Python f-string, so {revenue} in a text is a
//     reference to a member and not a word.
//   - They state only what the model or the warehouse proves. A member's texts stand in its cube file, where every view
//     that shows it inherits them.
//
// A new, renamed or swapped member fails here until somebody adds it to VIEWS below on purpose, with its description.
// The files are read as text, without a YAML package, so only the forms the model uses are understood: a text on one
// line (plain or in quotes) or a folded block (>-). Any other form fails and says so. What Cube makes of the texts is not
// tested here; tests/ui/pages/model-texts.mjs looks at the page that shows them. Run with the other hook tests, as
// tests/cube/logger-hook.test.mjs shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const modelDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'cube', 'model');

// Every member each view shows: its name in the view, and the cube and member it comes from.
const VIEWS = {
  sales: {
    order_id: 'orders.id',
    ordered_at: 'line_items.ordered_at',
    revenue: 'line_items.revenue',
    units: 'line_items.units',
    cost: 'line_items.cost',
    gross_profit: 'line_items.gross_profit',
    gross_margin: 'line_items.gross_margin',
    line_count: 'line_items.line_count',
    discount_rate: 'line_items.discount_rate',
    category: 'products.category',
    brand: 'products.brand',
    product: 'products.name',
    channel: 'orders.channel',
    status: 'orders.status',
    country: 'customers.country',
    city: 'customers.city',
    segment: 'customers.segment',
  },
  orders_overview: {
    order_id: 'orders.id',
    created_at: 'orders.created_at',
    status: 'orders.status',
    channel: 'orders.channel',
    count: 'orders.count',
    completed_count: 'orders.completed_count',
    returned_count: 'orders.returned_count',
    return_rate: 'orders.return_rate',
    customers_count: 'orders.customers_count',
    country: 'customers.country',
    city: 'customers.city',
    segment: 'customers.segment',
  },
};
// The members that need an ai_context, because their name or description alone misleads. The views need one too.
const NEED_CONTEXT = [
  'line_items.revenue', 'line_items.cost', 'line_items.gross_profit', 'line_items.gross_margin', 'line_items.line_count',
  'line_items.discount_rate', 'orders.return_rate', 'orders.customers_count', 'orders.count', 'orders.status',
  'orders.channel', 'customers.segment', 'customers.country',
];
const DESCRIPTION = { min: 20, max: 200 };
const CONTEXT = { min: 20, max: 600 };

const indentOf = (line) => line.length - line.trimStart().length;
const isText = (line) => line.trim() !== '' && !line.trim().startsWith('#');
const read = (kind, name) => fs.readFileSync(path.join(modelDir, kind, `${name}.yml`), 'utf8').split('\n');
const names = (kind) => fs.readdirSync(path.join(modelDir, kind)).sort();

/** The text of the key on line `at`, as YAML reads it, for the forms the header names. */
function textAt(lines, at) {
  const [, raw] = lines[at].match(/^\s*(?:- )?\w+:(.*)$/);
  const value = raw.trim();
  const inner = [];
  for (let i = at + 1; i < lines.length && (lines[i].trim() === '' || indentOf(lines[i]) > indentOf(lines[at])); i += 1) inner.push(lines[i]);
  while (inner.length && inner.at(-1).trim() === '') inner.pop();
  if (value === '>-') {
    assert.ok(inner.length, `line ${at + 1}: an empty block`);
    // A blank or a deeper line would put a line break into the text.
    for (const l of inner) assert.equal(l.trim() ? indentOf(l) : -1, indentOf(inner[0]), `line ${at + 1}: a block with an uneven or blank line`);
    return inner.map((l) => l.trim()).join(' ');
  }
  assert.equal(inner.length, 0, `line ${at + 1}: a text over several lines must be a block with >-`);
  if (value.startsWith('"')) return JSON.parse(value);
  if (value.startsWith("'")) {
    assert.match(value, /^'(?:[^']|'')*'$/, `line ${at + 1}: a quote that is not closed`);
    return value.slice(1, -1).replaceAll("''", "'");
  }
  assert.doesNotMatch(value, /^[[\]{}&*!|>%@`#,?-]|: | #|:$/, `line ${at + 1}: this plain text needs quotes`);
  return value;
}

/** The lines of the list entry or key that starts on line `at`: from there to the next line that is not deeper. */
function blockEnd(lines, at) {
  let end = at + 1;
  while (end < lines.length && (!isText(lines[end]) || indentOf(lines[end]) > indentOf(lines[at]))) end += 1;
  return end;
}

/** The description and ai_context of the entry `- name: …` on line `at`; null for one that is missing. */
function textsOf(lines, at) {
  const own = indentOf(lines[at]) + 2;
  const end = blockEnd(lines, at);
  const find = (key, from, to, indent) => {
    const hits = [];
    for (let i = from; i < to; i += 1) if (isText(lines[i]) && indentOf(lines[i]) === indent && lines[i].trimStart().startsWith(`${key}:`)) hits.push(i);
    assert.ok(hits.length <= 1, `line ${at + 1}: ${key} stands there ${hits.length} times`);
    return hits[0];
  };
  const description = find('description', at + 1, end, own);
  const meta = find('meta', at + 1, end, own);
  let context;
  if (meta !== undefined) {
    assert.equal(lines[meta].trim(), 'meta:', `line ${meta + 1}: meta must have its keys on lines of their own`);
    context = find('ai_context', meta + 1, blockEnd(lines, meta), own + 2);
  }
  return {
    description: description === undefined ? null : textAt(lines, description),
    context: context === undefined ? null : textAt(lines, context),
  };
}

/** The line of the one entry `- name: <name>` at this indent. */
function entry(lines, name, indent, where) {
  const hits = lines.flatMap((l, i) => (l === `${' '.repeat(indent)}- name: ${name}` ? [i] : []));
  assert.equal(hits.length, 1, `${where}: found ${hits.length} times`);
  return hits[0];
}

/** What a view shows, from its `cubes:` list: { name in the view: 'cube.member' }. */
function shown(lines, view) {
  const start = lines.findIndex((l) => l === '    cubes:');
  assert.ok(start > 0, `${view}: no list "cubes:"`);
  const out = {};
  let cube = null;
  for (const line of lines.slice(start + 1, blockEnd(lines, start)).filter(isText)) {
    const text = line.trim();
    const from = text.match(/^- join_path: ([\w.]+)$/);
    const list = text.match(/^includes: \[(.+)\]$/);
    if (from) cube = from[1].split('.').at(-1);
    else if (list) {
      for (const [item] of list[1].matchAll(/\{[^}]*\}|[^,\s][^,]*/g)) {
        const alias = item.match(/^\{name: (\w+), alias: (\w+)\}$/);
        assert.ok(alias || /^\w+$/.test(item), `${view}: "${item}" in includes is not understood`);
        const [member, name] = alias ? [alias[1], alias[2]] : [item, item];
        assert.equal(Object.hasOwn(out, name), false, `${view}.${name} is shown twice`);
        out[name] = `${cube}.${member}`;
      }
    } else assert.equal(text, 'prefix: false', `${view}: this line of "cubes:" is not understood`);
  }
  return out;
}

const members = [...new Set(Object.values(VIEWS).flatMap((v) => Object.values(v)))].sort();
const memberTexts = (id) => {
  const [cube, name] = id.split('.');
  const lines = read('cubes', cube);
  return textsOf(lines, entry(lines, name, 6, id));
};
const viewTexts = (view) => {
  const lines = read('views', view);
  return textsOf(lines, entry(lines, view, 2, view));
};
const within = (text, { min, max }, what) => {
  assert.ok(text !== null, `${what} is missing`);
  assert.ok(text.length >= min && text.length <= max, `${what} has ${text.length} characters, wanted ${min} to ${max}`);
};

test('the views are the ones listed here, each alone in its file', () => {
  assert.deepEqual(names('views'), Object.keys(VIEWS).map((v) => `${v}.yml`).sort());
  for (const view of Object.keys(VIEWS)) {
    const entries = read('views', view).filter((l) => /^ {2}- name:/.test(l));
    assert.deepEqual(entries, [`  - name: ${view}`], `${view}.yml`);
  }
});

test('each view shows exactly the members listed here, each from the cube listed here', () => {
  for (const [view, want] of Object.entries(VIEWS)) assert.deepEqual(shown(read('views', view), view), want, view);
});

test('every member a view shows has a description in its cube, and every view has one', () => {
  for (const id of members) within(memberTexts(id).description, DESCRIPTION, `the description of ${id}`);
  for (const view of Object.keys(VIEWS)) within(viewTexts(view).description, DESCRIPTION, `the description of ${view}`);
});

test('the views and the members that mislead without one have an ai_context, and none is too long', () => {
  for (const id of members) {
    const { context } = memberTexts(id);
    if (context !== null || NEED_CONTEXT.includes(id)) within(context, CONTEXT, `the ai_context of ${id}`);
  }
  for (const id of NEED_CONTEXT) assert.ok(members.includes(id), `${id} is in no view`);
  for (const view of Object.keys(VIEWS)) within(viewTexts(view).context, CONTEXT, `the ai_context of ${view}`);
});

test('no description or ai_context, shown or not, holds a brace, a backslash, a control character or a web address', () => {
  let seen = 0;
  for (const kind of ['cubes', 'views']) {
    for (const file of names(kind)) {
      const lines = read(kind, file.replace(/\.yml$/, ''));
      lines.forEach((line, i) => {
        if (!/^\s*(?:- )?(?:description|ai_context):/.test(line)) return;
        const text = textAt(lines, i);
        const where = `${kind}/${file}:${i + 1}`;
        assert.doesNotMatch(text, /[{}\\]/, `${where}: a brace or a backslash`);
        // Cc: control characters; Cf: zero-width, bidirectional and tag characters; Zl and Zp: line separators.
        assert.doesNotMatch(text, /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u, `${where}: a control or invisible character`);
        assert.doesNotMatch(text, /:\/\/|\bwww\.|\bmailto:/i, `${where}: a web address`);
        seen += 1;
      });
    }
  }
  assert.ok(seen >= members.length, `only ${seen} texts were read`);
});
