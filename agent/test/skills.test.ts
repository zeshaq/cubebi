import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Config } from '../src/config.js';
import { skillMenu, visibleSkills } from '../src/skills.js';

function makeSkill(name: string, conditions?: unknown) {
  return {
    name,
    header: {
      name,
      title: name + ' title',
      description: name + ' description',
      ...(conditions === undefined ? {} : { conditions }),
    } as Record<string, unknown>,
    body: name + ' body',
  };
}

function configWith(skills: ReturnType<typeof makeSkill>[]): Config {
  return { state: 'ready', settings: {}, rules: [], certified_queries: [], skills };
}

const names = (skills: readonly { name: string }[]) => skills.map(skill => skill.name);

test('visibleSkills returns unconditional and empty-condition skills sorted by name, as the same objects', () => {
  const zeta = makeSkill('zeta');
  const alpha = makeSkill('alpha', []);
  const mid = makeSkill('mid');
  const config = configWith([zeta, alpha, mid]);
  const result = visibleSkills(config, { groups: [], country: null });
  assert.deepEqual(names(result), ['alpha', 'mid', 'zeta']);
  assert.equal(result[0], alpha);
  assert.equal(result[1], mid);
  assert.equal(result[2], zeta);
  assert.notEqual(result, config.skills);
  assert.deepEqual(names(config.skills), ['zeta', 'alpha', 'mid']);
  assert.deepEqual(visibleSkills(configWith([]), { groups: [], country: null }), []);
});

test('group, groups and country conditions match any listed value, exactly', () => {
  const config = configWith([
    makeSkill('single', [{ group: 'finance' }]),
    makeSkill('any', [{ groups: ['finance', 'sales'] }]),
    makeSkill('eu', [{ user_attribute: 'country', values: ['Germany', 'France'] }]),
  ]);
  assert.deepEqual(names(visibleSkills(config, { groups: ['sales'], country: 'France' })), ['any', 'eu']);
  assert.deepEqual(names(visibleSkills(config, { groups: ['finance'], country: null })), ['any', 'single']);
  assert.deepEqual(names(visibleSkills(config, { groups: ['Finance'], country: 'germany' })), []);
  assert.deepEqual(names(visibleSkills(config, { groups: [], country: 'Spain' })), []);
});

test('all conditions must hold, and a null country denies country conditions', () => {
  const config = configWith([
    makeSkill('both', [{ group: 'finance' }, { user_attribute: 'country', values: ['Germany'] }]),
    makeSkill('two-groups', [{ group: 'finance' }, { group: 'sales' }]),
    makeSkill('open'),
  ]);
  assert.deepEqual(
    names(visibleSkills(config, { groups: ['finance', 'sales'], country: 'Germany' })),
    ['both', 'open', 'two-groups'],
  );
  assert.deepEqual(
    names(visibleSkills(config, { groups: ['finance'], country: 'Germany' })),
    ['both', 'open'],
  );
  assert.deepEqual(
    names(visibleSkills(config, { groups: ['finance', 'sales'], country: null })),
    ['open', 'two-groups'],
  );
  assert.deepEqual(names(visibleSkills(config, { groups: ['sales'], country: 'Germany' })), ['open']);
});

test('unknown or malformed conditions deny without throwing, even when the identity would match', () => {
  const bad: unknown[] = [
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
    'finance',
    { group: 'finance' },
  ];
  for (const conditions of bad) {
    assert.deepEqual(
      visibleSkills(configWith([makeSkill('suspect', conditions)]), { groups: ['finance', 'sales'], country: 'Germany' }),
      [],
    );
  }
  const mixed = configWith([
    makeSkill('mixed', [{ group: 'finance' }, { user_attribute: 'language', values: ['en'] }]),
  ]);
  assert.deepEqual(visibleSkills(mixed, { groups: ['finance'], country: 'Germany' }), []);
});


test('skillMenu exposes only name, title and description for visible skills, sorted by name', () => {
  const config = configWith([
    makeSkill('zeta', [{ group: 'finance' }]),
    makeSkill('alpha'),
    makeSkill('hidden', [{ group: 'ops' }]),
    makeSkill('mid', [{ user_attribute: 'country', values: ['Germany'] }]),
  ]);
  assert.deepEqual(skillMenu(config, { groups: ['finance'], country: 'Germany' }), [
    { name: 'alpha', title: 'alpha title', description: 'alpha description' },
    { name: 'mid', title: 'mid title', description: 'mid description' },
    { name: 'zeta', title: 'zeta title', description: 'zeta description' },
  ]);
  assert.deepEqual(skillMenu(config, { groups: [], country: null }), [
    { name: 'alpha', title: 'alpha title', description: 'alpha description' },
  ]);
  assert.deepEqual(skillMenu(configWith([]), { groups: [], country: null }), []);
});
