function cubeList(cubes) {
  if (Array.isArray(cubes)) return cubes;
  if (Array.isArray(cubes?.cubes)) return cubes.cubes;
  return [];
}

function addMembers(map, entries) {
  if (!Array.isArray(entries)) return;
  for (const entry of entries) {
    if (entry && typeof entry === 'object' && typeof entry.name === 'string' && entry.name && !map.has(entry.name)) {
      map.set(entry.name, entry);
    }
  }
}

export function membersOf(cubes) {
  const map = new Map();
  for (const cube of cubeList(cubes)) {
    if (!cube || typeof cube !== 'object') continue;
    addMembers(map, cube.measures);
    addMembers(map, cube.dimensions);
    addMembers(map, cube.segments);
  }
  return map;
}

export function addsUp(member) {
  if (!member || typeof member !== 'object') return false;
  if (member.cumulative) return false;
  const aggType = member.aggType;
  return aggType === 'count' || aggType === 'sum';
}

function lookupMember(members, name) {
  if (members instanceof Map) return members.get(name);
  if (Array.isArray(members)) {
    for (const entry of members) {
      if (entry && typeof entry === 'object') {
        if (entry.name === name) return entry;
        for (const kind of ['measures', 'dimensions', 'segments']) {
          if (Array.isArray(entry[kind])) {
            const found = entry[kind].find((candidate) => candidate?.name === name);
            if (found) return found;
          }
        }
      }
    }
    return undefined;
  }
  if (members && typeof members === 'object' && Object.hasOwn(members, name)) return members[name];
  return undefined;
}

function isMeasureEntry(entry) {
  return Boolean(entry && typeof entry === 'object' && ('aggType' in entry || entry.type === 'measure'));
}

function unsafeFilter(node, lookup, queryMeasures) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return true;
  let unsafe = false;
  let hasGroup = false;
  for (const group of [node.and, node.or]) {
    if (group === undefined) continue;
    hasGroup = true;
    if (!Array.isArray(group)) return true;
    for (const child of group) if (unsafeFilter(child, lookup, queryMeasures)) unsafe = true;
  }
  if (hasGroup && typeof node.member !== 'string' && typeof node.dimension !== 'string') return unsafe;
  if (typeof node.member === 'string' && node.member) {
    if (queryMeasures.has(node.member)) return true;
    const entry = lookup(node.member);
    if (entry === undefined) return true;
    if (isMeasureEntry(entry)) return true;
    return unsafe;
  }
  if (typeof node.dimension === 'string' && node.dimension) {
    if (queryMeasures.has(node.dimension)) return true;
    const entry = lookup(node.dimension);
    if (entry === undefined) return true;
    if (isMeasureEntry(entry)) return true;
    return unsafe;
  }
  return true;
}

export function canFill(query, members, measureName) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) return false;
  if (typeof measureName !== 'string' || !measureName) return false;
  if (query.ungrouped) return false;
  if (query.offset !== undefined && query.offset !== null && query.offset !== '' && Number.isFinite(Number(query.offset)) && Number(query.offset) > 0) return false;
  const member = lookupMember(members, measureName);
  if (member === undefined) return false;
  if (!addsUp(member)) return false;
  if (query.filters === undefined || query.filters === null) return true;
  const filters = Array.isArray(query.filters) ? query.filters : [query.filters];
  const queryMeasures = new Set(Array.isArray(query.measures) ? query.measures.filter((name) => typeof name === 'string') : []);
  const lookup = (name) => lookupMember(members, name);
  for (const filter of filters) if (unsafeFilter(filter, lookup, queryMeasures)) return false;
  return true;
}
