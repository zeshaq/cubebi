import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guidanceTool, selectRules, readRule, systemRules, withGuidance } from '../src/rules.js';

function makeRule(name: string, type: string, conditions?: unknown[]) {
  return {
    name,
    header: {
      name,
      type,
      ...(type === 'agent_requested' ? { description: name + ' description' } : {}),
      ...(conditions === undefined ? {} : { conditions }),
    } as Record<string, unknown>,
    body: name + ' body',
  };
}

function configWith(rules: ReturnType<typeof makeRule>[]) {
  return { state: 'ready' as const, settings: {}, rules, certified_queries: [], skills: [] };
}

const names = (rules: ReturnType<typeof makeRule>[]) => rules.map(r => r.name);

test('read_guidance points only to exact names advertised in the system prompt', () => {
  const rule = makeRule('on-request', 'agent_requested');
  const selection = selectRules(configWith([rule]), {});
  const { description } = guidanceTool(selection.requested);
  assert.match(description, /only if.*description.*relevant/i);
  assert.match(description, /kind.*"rule".*exact name.*system prompt/i);
  assert.match(description, /never guess.*skip.*no entry matches/i);
  const entry = 'Available rule <name>: <description>';
  assert.ok(description.includes(entry));
  assert.equal(systemRules(selection), entry.replace('<name>', rule.name)
    .replace('<description>', String(rule.header.description)));
  assert.equal(readRule(selection.requested, { kind: 'rule', name: rule.name }), rule);
  assert.equal(readRule(selection.requested, { kind: 'rule', name: rule.header.description }), undefined);
});

test('unconditional rules are partitioned by type, in config order, as the same objects', () => {
  const requested = makeRule('on-request', 'agent_requested');
  const emptyConditions = makeRule('empty-conditions', 'always', []);
  const config = configWith([
    makeRule('first-always', 'always'),
    requested,
    emptyConditions,
    makeRule('second-requested', 'agent_requested', []),
  ]);
  const result = selectRules(config, {});
  assert.deepEqual(names(result.always), ['first-always', 'empty-conditions']);
  assert.deepEqual(names(result.requested), ['on-request', 'second-requested']);
  assert.equal(result.requested[0], requested);
});

test('a single group condition requires membership of that group', () => {
  const config = configWith([makeRule('finance-only', 'always', [{ group: 'finance' }])]);
  assert.deepEqual(names(selectRules(config, { groups: ['sales', 'finance'] }).always), ['finance-only']);
  assert.deepEqual(selectRules(config, { groups: ['sales'] }).always, []);
  assert.deepEqual(selectRules(config, { groups: [] }).always, []);
  assert.deepEqual(selectRules(config, {}).always, []);
  assert.deepEqual(selectRules(config, { country: 'Germany' }).always, []);
  // Membership is exact, not case-insensitive.
  assert.deepEqual(selectRules(config, { groups: ['Finance', 'FINANCE'] }).always, []);
});

test('a groups condition matches on any listed group, not all of them', () => {
  const config = configWith([makeRule('staff', 'agent_requested', [{ groups: ['finance', 'sales'] }])]);
  assert.deepEqual(names(selectRules(config, { groups: ['sales'] }).requested), ['staff']);
  assert.deepEqual(names(selectRules(config, { groups: ['ops', 'finance'] }).requested), ['staff']);
  assert.deepEqual(names(selectRules(config, { groups: ['sales', 'sales'] }).requested), ['staff']);
  assert.deepEqual(selectRules(config, { groups: ['ops'] }).requested, []);
  assert.deepEqual(selectRules(config, { groups: [] }).requested, []);
  assert.deepEqual(selectRules(config, {}).requested, []);
});

test('a country condition matches any listed value, and a missing country denies only country rules', () => {
  const config = configWith([
    makeRule('de-fr', 'always', [{ user_attribute: 'country', values: ['Germany', 'France'] }]),
    makeRule('finance-only', 'always', [{ group: 'finance' }]),
  ]);
  assert.deepEqual(names(selectRules(config, { country: 'Germany' }).always), ['de-fr']);
  assert.deepEqual(names(selectRules(config, { country: 'France' }).always), ['de-fr']);
  assert.deepEqual(names(selectRules(config, { groups: ['finance'] }).always), ['finance-only']);
  assert.deepEqual(selectRules(config, { country: 'Spain' }).always, []);
  assert.deepEqual(selectRules(config, { country: '' }).always, []);
  assert.deepEqual(selectRules(config, { country: 'germany' }).always, []);
  assert.deepEqual(names(selectRules(config, { groups: ['finance'], country: undefined }).always), ['finance-only']);
});

test('all conditions must hold: one failing condition denies the rule', () => {
  const config = configWith([
    makeRule('finance-in-germany', 'always', [
      { group: 'finance' },
      { user_attribute: 'country', values: ['Germany'] },
    ]),
    makeRule('both-groups', 'agent_requested', [{ group: 'finance' }, { group: 'sales' }]),
  ]);
  assert.deepEqual(
    names(selectRules(config, { groups: ['finance', 'sales'], country: 'Germany' }).always),
    ['finance-in-germany'],
  );
  assert.deepEqual(
    names(selectRules(config, { groups: ['finance', 'sales'], country: 'Germany' }).requested),
    ['both-groups'],
  );
  assert.deepEqual(selectRules(config, { groups: ['finance'], country: 'Germany' }).requested, []);
  assert.deepEqual(selectRules(config, { groups: ['finance', 'sales'], country: 'France' }).always, []);
  assert.deepEqual(selectRules(config, { groups: ['sales'], country: 'Germany' }).always, []);
});

test('missing identity values deny conditioned rules but never unconditional ones', () => {
  const config = configWith([
    makeRule('open', 'always'),
    makeRule('group-rule', 'always', [{ group: 'finance' }]),
    makeRule('country-rule', 'agent_requested', [{ user_attribute: 'country', values: ['Germany'] }]),
  ]);
  for (const identity of [{}, { groups: undefined, country: undefined }, { groups: [] }, { country: '' }]) {
    const result = selectRules(config, identity);
    assert.deepEqual(names(result.always), ['open']);
    assert.deepEqual(result.requested, []);
  }
});

test('unknown or malformed conditions deny without throwing, even when the identity would match', () => {
  const unknown: unknown[][] = [
    [{ user_attribute: 'department', values: ['HR'] }],
    [{ user_attribute: 'country' }],
    [{ user_attribute: 'country', values: 'Germany' }],
    [{ user_attribute: 'country', values: [] }],
    [{ group: 42 }],
    [{ group: '' }],
    [{ groups: 'finance' }],
    [{ groups: [] }],
    [{ groups: ['finance', 42] }],
    [{ unknown: 'finance' }],
    [{}],
    [{ group: 'finance', values: ['Germany'] }],
    ['finance'],
    [null],
    [42],
  ];
  const identity = { groups: ['', 'finance', 'sales'], country: 'Germany' };
  for (const conditions of unknown) {
    const result = selectRules(configWith([makeRule('suspect', 'always', conditions)]), identity);
    assert.deepEqual(result, { always: [], requested: [] });
  }
  // An unknown condition denies a rule even when its other conditions hold.
  const mixed = selectRules(
    configWith([makeRule('mixed', 'always', [{ group: 'finance' }, { user_attribute: 'language', values: ['en'] }])]),
    identity,
  );
  assert.deepEqual(mixed, { always: [], requested: [] });
});

test('malformed identity values deny instead of matching or throwing', () => {
  const config = configWith([
    makeRule('group-rule', 'always', [{ group: 'finance' }]),
    makeRule('country-rule', 'always', [{ user_attribute: 'country', values: ['Germany'] }]),
  ]);
  assert.deepEqual(selectRules(config, { groups: 'finance' } as never), { always: [], requested: [] });
  assert.deepEqual(selectRules(config, { groups: ['finance', 42] } as never), { always: [], requested: [] });
  assert.deepEqual(selectRules(config, { country: 42 } as never), { always: [], requested: [] });
});

test('rules of an unknown type belong to neither bucket, and selection does not mutate the config', () => {
  const config = configWith([
    makeRule('open', 'always'),
    makeRule('odd', 'sometimes'),
  ]);
  const result = selectRules(config, {});
  assert.deepEqual(names(result.always), ['open']);
  assert.deepEqual(result.requested, []);
  assert.notEqual(result.always, config.rules);
  assert.deepEqual(names(config.rules), ['open', 'odd']);
  assert.deepEqual(selectRules(configWith([]), { groups: ['finance'], country: 'Germany' }), {
    always: [],
    requested: [],
  });
});

test('only exact selected names can load, and scoped guidance follows the shared prefix', () => {
  const config = configWith([
    makeRule('special', 'always', [{group:'sales'}]),
    makeRule('restricted', 'agent_requested', [{group:'finance'}]),
    makeRule('common', 'always'),
    makeRule('percentages', 'agent_requested'),
  ]);
  const selected = selectRules(config, {groups:['sales']});
  assert.equal(systemRules(selected), systemRules(selectRules(config, {})) + '\n\nspecial body');
  assert.doesNotMatch(systemRules(selected), /restricted|percentages body/);
  for (const name of ['restricted', 'absent', 'common', '../percentages', 'Percentages', 'percentages.md',
    '__proto__', 'constructor', 'toString', null, {}, ['percentages']]) {
    assert.equal(readRule(selected.requested, {kind:'rule',name}), undefined);
  }
  const input = {kind:'rule',name:'percentages'};
  assert.equal(readRule(selected.requested, {...input,body:'inject'}), undefined);
  assert.equal(readRule(selected.requested, Object.create(input)), undefined);
  assert.equal(readRule(selected.requested, input)?.body, 'percentages body');
});

test('a result from another tool, mismatched id or unselected rule cannot add system text', () => {
  const requested = [makeRule('percentages','agent_requested')];
  for (const [name,id,rule] of [['query','id','percentages'],['read_guidance','other','percentages'],
    ['read_guidance','id','restricted']] as const) {
    const messages = withGuidance([
      { role:'assistant',content:[{ type:'tool_use',id:'id',name,input:{kind:'rule',name:rule} }] },
      { role:'user',content:[{ type:'tool_result',tool_use_id:id,content:'{"loaded":true}' }] },
    ],requested);
    assert.equal(messages.length,2);
  }
});
