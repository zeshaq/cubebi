const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function replacement(renamed, member) {
  if (typeof member !== 'string') return undefined;
  let next;
  if (renamed instanceof Map) {
    next = renamed.get(member);
  } else if (isRecord(renamed) && Object.hasOwn(renamed, member)) {
    next = renamed[member];
  } else {
    return undefined;
  }
  return typeof next === 'string' && next !== '' && next !== member ? next : undefined;
}

function switchStrings(list, renamed) {
  if (!Array.isArray(list)) return list;
  let changed = false;
  const next = list.map((item) => {
    const target = replacement(renamed, item);
    if (target === undefined) return item;
    changed = true;
    return target;
  });
  return changed ? next : list;
}

function switchMemberEntries(list, renamed) {
  if (!Array.isArray(list)) return list;
  let changed = false;
  const next = list.map((entry) => {
    if (typeof entry === 'string') {
      const target = replacement(renamed, entry);
      if (target === undefined) return entry;
      changed = true;
      return target;
    }
    if (!isRecord(entry)) return entry;
    const target = replacement(renamed, entry.member);
    if (target === undefined) return entry;
    changed = true;
    return { ...entry, member: target };
  });
  return changed ? next : list;
}

function switchSeries(list, renamed) {
  if (!Array.isArray(list)) return list;
  let changed = false;
  const next = list.map((entry) => {
    if (!isRecord(entry) || !Array.isArray(entry.id) || !entry.id.length) return entry;
    const target = replacement(renamed, entry.id[entry.id.length - 1]);
    if (target === undefined) return entry;
    changed = true;
    return { ...entry, id: [...entry.id.slice(0, -1), target] };
  });
  return changed ? next : list;
}

function switchCombo(combo, renamed) {
  if (!isRecord(combo)) return combo;
  const lines = switchStrings(combo.lines, renamed);
  return lines === combo.lines ? combo : { ...combo, lines };
}

function switchTable(table, renamed) {
  if (!isRecord(table)) return table;
  const columns = switchMemberEntries(table.columns, renamed);
  const pivot = switchStrings(table.pivot, renamed);
  const rules = switchMemberEntries(table.rules, renamed);
  if (columns === table.columns && pivot === table.pivot && rules === table.rules) return table;
  const next = { ...table };
  if (columns !== table.columns) next.columns = columns;
  if (pivot !== table.pivot) next.pivot = pivot;
  if (rules !== table.rules) next.rules = rules;
  return next;
}

function switchResult(result, renamed) {
  const topN = result?.topN;
  if (!isRecord(topN)) return result;
  const measure = replacement(renamed, topN.measure);
  const by = replacement(renamed, topN.by);
  if (!measure && !by) return result;
  return { ...result, topN: { ...topN, ...(measure && { measure }), ...(by && { by }) } };
}

export function switchOptions(options, renamed) {
  if (!isRecord(options)) return options;
  if (!renamed || (renamed instanceof Map ? renamed.size === 0 : !isRecord(renamed))) return options;
  if (typeof options.type === 'string' && ('options' in options || 'result' in options)) {
    const inner = switchOptions(options.options, renamed);
    const result = switchResult(options.result, renamed);
    if (inner === options.options && result === options.result) return options;
    const next = { ...options };
    if (inner !== options.options) next.options = inner;
    if (result !== options.result) next.result = result;
    return next;
  }
  const series = switchSeries(options.series, renamed);
  const combo = switchCombo(options.combo, renamed);
  const table = switchTable(options.table, renamed);
  if (series === options.series && combo === options.combo && table === options.table) return options;
  const next = { ...options };
  if (series !== options.series) next.series = series;
  if (combo !== options.combo) next.combo = combo;
  if (table !== options.table) next.table = table;
  return next;
}
