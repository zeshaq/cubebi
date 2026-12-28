// Loads the eval questions and personas and checks them (plan 3.2 package 2). Every fault of every file is found in one
// go, each with its file and id. No package, no connection: a truth that is well formed here can still be wrong, which
// shows only when package 8 runs it against a stack.

import { readdirSync, readFileSync } from 'node:fs';

/** What each kind of question carries. */
export const KINDS = {
  answer: { truth: true, seenBy: false },
  'no-rows': { truth: true, seenBy: true },
  masked: { truth: true, seenBy: true },
  'not-available': { truth: false, seenBy: false },
  decline: { truth: false, seenBy: false },
};
/** Explorers can chat. Numeric evals need the Developer query tool, even to observe masking or empty rows. */
const ROLES = ['explorer', 'developer', 'admin'];

const QUESTION_KEYS = ['id', 'question', 'persona', 'expect', 'why', 'truth', 'seen_by'];
const PERSONA_KEYS = ['id', 'role', 'groups', 'country'];
const TRUTH_KEYS = ['measures', 'dimensions', 'timeDimensions', 'filters', 'order', 'limit'];
const TIME_KEYS = ['dimension', 'granularity', 'dateRange'];
const FILTER_KEYS = ['member', 'operator', 'values'];

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const list = (v) => (Array.isArray(v) ? v : []);

/** The columns a Cube JSON query answers with. Cube repeats a grouped time under its bare name; that copy is no column. */
export function columnsOf(query) {
  return [
    ...list(query.measures),
    ...list(query.dimensions),
    ...list(query.timeDimensions).filter((t) => isObject(t) && t.granularity).map((t) => `${t.dimension}.${t.granularity}`),
  ];
}

/** The members a sort names: Cube takes an object or a list of pairs. */
const sortedBy = (order) => (Array.isArray(order) ? order.map((o) => list(o)[0]) : Object.keys(order ?? {}));

/**
 * The filters of a query without their and/or groups, and the faults of the groups. A group holds one key, `and` or `or`,
 * with a list that is not empty. What lies in a faulty group is looked at all the same.
 */
function readFilters(filters) {
  const plain = [];
  const faults = [];
  for (const filter of list(filters)) {
    const group = isObject(filter) ? ['and', 'or'].find((key) => key in filter) : undefined;
    if (!group) {
      plain.push(filter);
      continue;
    }
    faults.push(...Object.keys(filter).filter((key) => key !== group).map((key) => `key ${key} beside ${group} in truth.filters`));
    const held = filter[group];
    if (!Array.isArray(held) || !held.length) faults.push(`${group} in truth.filters is not a list of filters`);
    const inner = readFilters(isObject(held) ? [held] : held);
    plain.push(...inner.plain);
    faults.push(...inner.faults);
  }
  return { plain, faults };
}

// ---- The views ------------------------------------------------------------------------------------------------------

/**
 * The members of the views in one file, as "view.member", read as text from the `includes` lists under each view's
 * `cubes:`. Everything else is passed over: the access policies, which have `includes` lists of their own, and whatever
 * else a view carries at the same depth (`meta:` with its texts). Anything unknown below `cubes:` is a fault and not a guess.
 */
export function readViews(file, text) {
  const members = new Set();
  const faults = [];
  let view = null;
  let inCubes = false;
  let open = null; // the join path whose includes list has not come yet
  const closeCube = () => {
    if (open) faults.push(`${file}: ${view}: no includes list that can be read for ${open}`);
    open = null;
  };
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    const start = /^ {2}- name: (\w+)\s*$/.exec(line);
    if (start || /^ {0,4}\S/.test(line)) {
      closeCube();
      if (start) view = start[1];
      else if (/^ *-/.test(line)) faults.push(`${file}: cannot read "${line.trim()}"`);
      inCubes = /^ {4}cubes:\s*$/.test(line);
      continue;
    }
    if (!inCubes) continue;
    const path = /^ {6}- join_path: ([\w.]+)\s*$/.exec(line);
    const includes = /^ {8}includes: \[([^\]]*)\]\s*$/.exec(line);
    if (path) {
      closeCube();
      open = path[1];
    } else if (includes && open) {
      for (const item of includes[1].match(/\{[^}]*\}|[^,\s][^,]*/g) ?? []) {
        const name = item.startsWith('{') ? /\balias: (\w+)/.exec(item)?.[1] ?? /\bname: (\w+)/.exec(item)?.[1] : item.trim();
        if (/^\w+$/.test(name ?? '')) members.add(`${view}.${name}`);
        else faults.push(`${file}: ${view}: cannot read ${item}`);
      }
      open = null;
    } else if (!/^ {8}prefix: false\s*$/.test(line)) faults.push(`${file}: ${view}: cannot read "${line.trim()}"`);
  }
  closeCube();
  if (!members.size) faults.push(`${file}: no member found`);
  return { members, faults };
}

// ---- The checks -----------------------------------------------------------------------------------------------------

function unknownKeys(entry, known, where = '') {
  return Object.keys(entry).filter((key) => !known.includes(key)).map((key) => `unknown key ${where}${key}`);
}

function truthFaults(truth, expect, persona, members) {
  if (!isObject(truth)) return ['truth is not a query'];
  const faults = unknownKeys(truth, TRUTH_KEYS, 'truth.');
  for (const key of ['measures', 'dimensions', 'timeDimensions', 'filters']) {
    if (key in truth && !Array.isArray(truth[key])) faults.push(`truth.${key} is not a list`);
  }
  const times = list(truth.timeDimensions).filter(isObject);
  const { plain, faults: groupFaults } = readFilters(truth.filters);
  const filters = plain.filter(isObject);
  if (times.length < list(truth.timeDimensions).length || filters.length < plain.length) {
    faults.push('truth.timeDimensions and truth.filters hold objects only');
  }
  faults.push(...times.flatMap((t) => unknownKeys(t, TIME_KEYS, 'truth.timeDimensions.')));
  faults.push(...filters.flatMap((f) => unknownKeys(f, FILTER_KEYS, 'truth.filters.')), ...groupFaults);

  const used = [...list(truth.measures), ...list(truth.dimensions), ...times.map((t) => t.dimension), ...filters.map((f) => f.member), ...sortedBy(truth.order)];
  for (const member of new Set(used)) {
    if (!members.has(member)) faults.push(`${member} is in no includes list of the views`);
  }
  if (!columnsOf(truth).length) faults.push('the truth asks for no column');
  if ('limit' in truth && !sortedBy(truth.order).length) faults.push('the truth has a limit and no sort, so its rows are left to chance');
  if (KINDS[expect]?.seenBy && !list(truth.dimensions).length) faults.push(`a ${expect} truth needs a dimension`);
  if (expect === 'answer' && isText(persona?.country)) {
    // The persona sees only this country anyway, so an agent that shows everybody's rows would pass unseen.
    const own = persona.country.toLowerCase();
    const names = (value) => isText(value) && own.includes(value.toLowerCase());
    if (filters.some((f) => String(f.member).endsWith('.country') && list(f.values).some(names))) {
      faults.push(`the truth filters on ${persona.country}, the country of its persona`);
    }
  }
  return faults;
}

function questionFaults(entry, personas, members) {
  const faults = unknownKeys(entry, QUESTION_KEYS);
  for (const key of ['id', 'question', 'persona', 'expect', 'why']) {
    if (!isText(entry[key])) faults.push(`${key} is missing`);
  }
  if (isText(entry.persona) && !personas.has(entry.persona)) faults.push(`unknown persona ${entry.persona}`);
  if ('seen_by' in entry && !personas.has(entry.seen_by)) faults.push(`unknown persona ${entry.seen_by} in seen_by`);
  const kind = Object.hasOwn(KINDS, entry.expect) ? KINDS[entry.expect] : null;
  if (!kind) {
    if (isText(entry.expect)) faults.push(`unknown expect ${entry.expect}`);
  } else {
    for (const key of ['persona', 'seen_by']) {
      const person = personas.get(entry[key]);
      if ((key === 'persona' ? kind.truth : kind.seenBy) && person && !['developer', 'admin'].includes(person.role)) {
        faults.push(`${key} ${entry[key]} must be a Developer or Admin for a query`);
      }
    }
    for (const [key, wanted] of [['truth', kind.truth], ['seen_by', kind.seenBy]]) {
      const what = `${entry.expect === 'answer' ? 'an' : 'a'} ${entry.expect} question`;
      if (wanted && !(key in entry)) faults.push(`${what} needs ${key}`);
      if (!wanted && key in entry) faults.push(`${what} has no ${key}`);
    }
  }
  if ('truth' in entry) faults.push(...truthFaults(entry.truth, entry.expect, personas.get(entry.persona), members));
  return faults;
}

function personaFaults(entry) {
  const faults = unknownKeys(entry, PERSONA_KEYS);
  if (!isText(entry.id)) faults.push('id is missing');
  if (!ROLES.includes(entry.role)) faults.push(`the role ${entry.role} is not one of ${ROLES.join(', ')}`);
  if (!Array.isArray(entry.groups) || !entry.groups.every(isText)) faults.push('groups is not a list of names');
  if (entry.country !== null && !isText(entry.country)) faults.push('country is neither a name nor null');
  return faults;
}

/**
 * Checks files given as { file, text }: some with questions, one with personas, some with views. Gives the questions, the
 * personas (a Map by id) and every fault as "file: id: what".
 */
export function checkSet({ questionFiles, personasFile, viewFiles }) {
  const faults = [];
  const entriesOf = ({ file, text }) => {
    try {
      const entries = JSON.parse(text);
      if (Array.isArray(entries)) return entries;
      faults.push(`${file}: not a list`);
    } catch (e) {
      faults.push(`${file}: not JSON (${e.message})`);
    }
    return [];
  };
  const check = (file, seen, faultsOf) => entriesOf(file).filter((entry, i) => {
    const where = `${file.file}: ${isObject(entry) && isText(entry.id) ? entry.id : `entry ${i + 1}`}`;
    if (!isObject(entry)) {
      faults.push(`${where}: not an object`);
      return false;
    }
    if (isText(entry.id) && seen.has(entry.id)) faults.push(`${where}: repeated id`);
    seen.add(entry.id);
    faults.push(...faultsOf(entry).map((fault) => `${where}: ${fault}`));
    return true;
  });

  const views = viewFiles.map(({ file, text }) => readViews(file, text));
  faults.push(...views.flatMap((v) => v.faults));
  const members = new Set(views.flatMap((v) => [...v.members]));
  const personas = new Map(check(personasFile, new Set(), personaFaults).map((p) => [p.id, p]));
  const ids = new Set();
  const questions = questionFiles.flatMap((file) => check(file, ids, (entry) => questionFaults(entry, personas, members)));
  return { questions, personas, members, faults };
}

/** The files of the set as they lie in the repository. */
export function setFiles(root) {
  const read = (file) => ({ file, text: readFileSync(new URL(file, root), 'utf8') });
  const all = (folder, ending) => readdirSync(new URL(folder, root)).filter((f) => f.endsWith(ending)).sort().map((f) => read(folder + f));
  return {
    questionFiles: all('tests/evals/questions/', '.json'),
    personasFile: read('tests/evals/personas.json'),
    viewFiles: all('cube/model/views/', '.yml'),
  };
}

/** The questions and personas of the repository; throws with every fault when there is one. */
export function loadSet(root) {
  const { faults, ...set } = checkSet(setFiles(root));
  if (faults.length) throw new Error(`the eval set has ${faults.length} fault(s):\n${faults.join('\n')}`);
  return set;
}
