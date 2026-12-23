// Which member of a Cube JSON tile a filter control applies to (plan 2.3, C4).
//
// `mapMember(control, query, cubes)` returns `{ member }` when the control can be
// applied to the tile, and `{ reason }` with a human-readable reason when it
// cannot. It is pure, never throws for bad input, and changes none of its
// arguments. `exclude` is not consulted here: the caller decides whether a
// control reaches a tile by id before asking which member it reaches.
//
// Matching, in order:
//   1. Direct: `control.member` itself is a visible, filterable dimension of a
//      view the query uses.
//   2. Explicit `also`: the first `also` entry that is such a dimension of a
//      view the query uses. This wins over the origin, for fields the origin
//      cannot tell apart (for example, different date fields).
//   3. Origin: a dimension of a view the query uses whose `aliasMember` is the
//      same origin as `control.member`'s `aliasMember`, when exactly one such
//      dimension exists. More than one is ambiguous and does not match.
//
// `cubes` is the `loadMeta()` result: an array of views with `measures` and
// `dimensions`. SQL tiles (`{ sql }`) take no Cube JSON filter.

const FILTERABLE_TYPES = new Set(['string', 'number', 'time', 'boolean']);

function isMemberName(name) {
  if (typeof name !== 'string') return false;
  const dot = name.indexOf('.');
  return dot > 0 && dot < name.length - 1 && !name.includes(' ', dot) && !/\s/.test(name);
}

const viewOf = (name) => (isMemberName(name) ? name.slice(0, name.indexOf('.')) : null);

function cubeList(cubes) {
  if (Array.isArray(cubes)) return cubes;
  if (cubes instanceof Map) return [...cubes.values()];
  if (Array.isArray(cubes?.cubes)) return cubes.cubes;
  return [];
}

function queryOf(query) {
  if (query && typeof query === 'object' && !Array.isArray(query) &&
      !('measures' in query) && !('dimensions' in query) && !('timeDimensions' in query) &&
      !('filters' in query) && !('sql' in query) && query.query && typeof query.query === 'object') {
    return query.query;
  }
  return query;
}

function filterMembers(filter, into) {
  if (!filter || typeof filter !== 'object') return;
  if (typeof filter.member === 'string') into.add(filter.member);
  for (const group of [filter.and, filter.or]) {
    if (Array.isArray(group)) for (const child of group) filterMembers(child, into);
  }
}

function viewsOf(query) {
  const views = new Set();
  const add = (name) => { const view = viewOf(name); if (view) views.add(view); };
  if (Array.isArray(query.measures)) query.measures.forEach(add);
  if (Array.isArray(query.dimensions)) query.dimensions.forEach(add);
  if (Array.isArray(query.timeDimensions)) {
    for (const entry of query.timeDimensions) add(typeof entry === 'string' ? entry : entry?.dimension);
  }
  if (Array.isArray(query.filters)) for (const filter of query.filters) {
    const members = new Set();
    filterMembers(filter, members);
    members.forEach(add);
  }
  return views;
}

function eligibility(record) {
  const { cube, entry } = record;
  if (cube?.public === false || entry.public === false || entry.isVisible === false) return 'hidden';
  if (typeof entry.type === 'string' && !FILTERABLE_TYPES.has(entry.type)) return 'unsupported';
  return 'ok';
}

export function mapMember(control, query, cubes) {
  if (!control || typeof control !== 'object' || !isMemberName(control.member)) {
    return { reason: 'The control has no valid member.' };
  }
  const member = control.member;
  const q = queryOf(query);
  if (!q || typeof q !== 'object' || Array.isArray(q)) {
    return { reason: 'The tile has no Cube JSON query.' };
  }
  if (typeof q.sql === 'string') {
    return { reason: 'This tile uses SQL, so a Cube JSON filter cannot be applied to it.' };
  }
  const views = viewsOf(q);
  if (views.size > 1) return { reason: 'The query combines several views.' };
  if (views.size === 0) {
    return { reason: 'The tile does not use any Cube view.' };
  }

  const dimensions = new Map();
  const measures = new Set();
  for (const cube of cubeList(cubes)) {
    if (!cube || typeof cube !== 'object') continue;
    if (Array.isArray(cube.measures)) {
      for (const measure of cube.measures) {
        if (typeof measure?.name === 'string') measures.add(measure.name);
      }
    }
    if (Array.isArray(cube.dimensions)) {
      for (const entry of cube.dimensions) {
        if (typeof entry?.name !== 'string' || !entry.name) continue;
        if (!dimensions.has(entry.name)) dimensions.set(entry.name, []);
        dimensions.get(entry.name).push({ cube, entry });
      }
    }
  }

  const source = dimensions.get(member)?.find(record => eligibility(record) === 'ok');
  if (!source && !views.has(viewOf(member))) return { reason: 'Source field unavailable.' };
  const inTileViews = (name) => views.has(viewOf(name));
  const eligible = (name) => {
    const records = dimensions.get(name) || [];
    for (const record of records) {
      if (record.entry.type !== source?.entry.type) continue;
      if (inTileViews(record.entry.name) && eligibility(record) === 'ok') return true;
    }
    return false;
  };
  let pending = null;

  // 1. Direct.
  if (inTileViews(member)) {
    if (eligible(member)) return { member };
    const records = (dimensions.get(member) || []).filter((record) => inTileViews(record.entry.name));
    if (records.some((record) => eligibility(record) === 'hidden')) {
      pending = `${member} is hidden and cannot be used as a filter.`;
    } else if (records.some((record) => eligibility(record) === 'unsupported')) {
      pending = `${member} is not a filterable dimension.`;
    }
    if (measures.has(member)) {
      pending = `${member} is a measure, not a dimension, so it cannot be filtered.`;
    }
  }

  if (pending) return { reason: pending };
  if (!source) return { reason: 'No dimension available for this filter.' };
  // 2. Explicit `also`, in order, ahead of the origin.
  if (Array.isArray(control.also)) {
    for (const candidate of control.also) {
      if (typeof candidate === 'string' && candidate !== member && inTileViews(candidate) && eligible(candidate)) {
        return { member: candidate };
      }
    }
  }

  // 3. Unambiguous `aliasMember` origin.
  const origin = (dimensions.get(member) || [])
    .map((record) => record.entry.aliasMember)
    .find((value) => typeof value === 'string' && value !== '');
  if (origin) {
    const matches = [];
    for (const [name, records] of dimensions) {
      if (!inTileViews(name) || matches.includes(name)) continue;
      if (records.some((record) => inTileViews(record.entry.name) &&
          record.entry.type === source?.entry.type && record.entry.aliasMember === origin && eligibility(record) === 'ok')) {
        matches.push(name);
      }
    }
    if (matches.length === 1) return { member: matches[0] };
    if (matches.length > 1) {
      return { reason: `More than one dimension in this tile's view matches ${member} (${matches.join(', ')}), so the filter cannot be applied unambiguously.` };
    }
  }

  return { reason: `No dimension in this tile's view matches ${member}.` };
}
