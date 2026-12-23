// Keep saved queries intact. Each derived query is based on the one the user
// submitted, never the server's query containing policy and masking filters.
import { availability, resultOptions } from './options.js';
import { addsUp, canFill, membersOf } from './additive.js';
import { rankingQuery, rankedQuery, earlierQuery } from './plan.js';
import { todayIn, earlierRange } from './periods.js';
import { places } from './places.js';
import { calculations, calculateRows, calculatedMetadata } from './calculated.js';
import { compareRows } from './compareRows.js';

const grouped = query => query.timeDimensions?.find(t => t.granularity);
const answer = result => result.loadResponse.results?.[0] ?? result.loadResponse;
const cut = result => result.rawData().length >= (result.query().limit || 10000);
const mask = (result, key) => result.query().maskedMembers?.some(m => m === key || m.member === key)
  || result.rawData().some(row => row[key] == null);

function sortedRows(result, rest, top, ranked, label, query) {
  const rows = result.rawData().slice();
  if (!top) return rows;
  if (rest) rows.push(...rest.rawData().map(row => ({ ...row, [top.by]: label })));
  const td = grouped(query);
  const key = td && td.dimension + '.' + td.granularity;
  const rank = new Map(ranked.map((v, i) => [v == null ? null : String(v), i]));
  const index = r => rank.get(r[top.by] == null ? null : String(r[top.by])) ?? rank.size;
  const order = Array.isArray(query.order) ? Object.fromEntries(query.order) : query.order || {};
  const primary = Object.keys(order)[0];
  if (primary && primary !== key && primary !== td?.dimension) return rows;
  const direction = (order[key] || order[td?.dimension]) === 'desc' ? -1 : 1;
  return rows.sort((a,b) => {
    const dateOrder = key ? direction * String(a[key]).localeCompare(String(b[key])) : 0;
    if (dateOrder) return dateOrder;
    if (a[top.by] === label || b[top.by] === label || !Object.keys(order).length) return index(a) - index(b);
    return 0;
  });
}

export function changeOf(now, before, meta) {
  if (now == null || before == null || now === '' || before === '') return null;
  const value = Number(now), original = Number(before);
  if (!Number.isFinite(value) || !Number.isFinite(original)) return null;
  if (meta?.format === 'percent') return value - original;
  if (/%/.test(meta?.format?.value || '')) return 100 * (value - original);
  return original === 0 ? null : 100 * (value - original) / Math.abs(original);
}

function annotation(main, past, members, query, unsafe) {
  const measures = {};
  for (const key of query.measures || []) {
    const meta = main.annotation().measures[key] || {};
    const member = members.get(key);
    const adds = !member ? {} : !addsUp(member) ? { adds: false }
      : !unsafe && canFill(query, members, key) && !mask(main, key) ? { adds: true } : {};
    measures[key] = { ...meta, ...adds };
    if (past) {
      const name = meta.shortTitle || meta.title || key;
      const previous = name + ' (earlier)';
      const change = name + (meta.format === 'percent' || /%/.test(meta.format?.value || '') ? ' (change, pp)' : ' (change)');
      measures[key + '~previous'] = { ...meta, shortTitle: previous, title: previous };
      measures[key + '~change'] = { type: 'number', shortTitle: change, title: change,
        format: change.endsWith('pp)') ? 'number' : 'percent' };
    }
  }
  return { ...main.annotation(), measures };
}

export async function analyze(query, viz, load, loadMeta, now = new Date()) {
  const options = resultOptions(viz);
  const { topN, compare } = options;
  const fields = calculations(options.calculated ?? [], query.measures || []);
  if (fields.length && query.timeDimensions?.some(td => td.compareDateRange)) {
    throw new Error('Use a single date range with calculated fields. Choose Compare to add an earlier period.');
  }
  const expanded = fields.length ? { ...query, measures: [...(query.measures || []), ...fields.map(f => f.key)] } : query;
  const calculated = calculatedMetadata(fields, compare);
  const time = grouped(query);
  if (!fields.length && !topN && !compare && (!time || query.timeDimensions.some(t => t.compareDateRange))) return load(query);
  const members = membersOf(await loadMeta().catch(error => {
    if (topN || compare) throw error;
    return [];
  }));
  const ok = availability(query, options, members);
  for (const key of ['topN', 'compare']) {
    if (options[key] && !ok[key].ok) throw new Error(ok[key].reason);
  }
  const answers = [];
  async function run(q) {
    const result = await load(q);
    answers.push(result);
    return result;
  }
  const notes = [];
  let ranked = [];
  let other = 'Other';
  if (topN) {
    const rank = await run(rankingQuery(query, topN));
    if (mask(rank, topN.measure)) throw new Error('This measure cannot be ranked.');
    ranked = rank.rawData().map(row => row[topN.by]);
    if (!ranked.length) throw new Error('No groups can be ranked for this selection.');
    while (ranked.includes(other)) other += ' (remaining)';
    notes.push('Top ' + topN.n + ' by ' + topN.measure + (topN.other ? ' + ' + other : ''));
  }
  const mainQuery = topN ? rankedQuery(query, topN, ranked) : query;
  const restQuery = topN?.other ? rankedQuery(query, topN, ranked, true) : null;
  const main = await run(mainQuery);
  const rest = restQuery ? await run(restQuery) : null;
  let data = calculateRows(sortedRows(main, rest, topN, ranked, other, query), fields, main, rest);
  const today = todayIn(main.query().timezone, now);
  let past = null, earlier = null, pairs = [];
  if (compare) {
    const stored = query.timeDimensions.find(t => t.dateRange);
    const resolved = main.query().timeDimensions.find(t => t.dimension === stored.dimension)?.dateRange;
    if (!Array.isArray(resolved) || resolved.length !== 2 ||
        !/^\d{4}-\d\d-\d\d(T00:00:00\.000)?$/.test(resolved[0]) ||
        !/^\d{4}-\d\d-\d\d(T23:59:59\.999)?$/.test(resolved[1])) {
      throw new Error('Choose a range of whole days to compare.');
    }
    const [from, to] = resolved.map(v => v.slice(0, 10));
    const granularity = time?.granularity;
    earlier = earlierRange({ stored: stored.dateRange, resolved: [from, to], granularity, compare, today });
    if (!earlier?.from) throw new Error('Choose a range that has already started.');
    const positions = time ? places({ range: { from, to: earlier.upTo || to }, earlier, granularity, compare }) : {};
    if (time && !positions?.pairs) throw new Error('Use a shorter range or coarser grouping to compare.');
    past = await run(earlierQuery(mainQuery, earlier));
    const pastRest = restQuery ? await run(earlierQuery(restQuery, earlier)) : null;
    const pastRows = calculateRows(sortedRows(past, pastRest, topN, ranked, other, query), fields, past, pastRest);
    pairs = positions.pairs || [];
    data = compareRows({ rows: data, earlier: pastRows, query: expanded, pairs, members });
    for (const row of data) for (const m of expanded.measures) {
      row[m + '~change'] = changeOf(row[m], row[m + '~previous'], calculated[m] || main.annotation().measures[m]);
    }
    notes.push('Compared with ' + earlier.from + ' – ' + earlier.to);
    if (positions?.left) notes.push(positions.left + ' unmatched earlier intervals');
  }
  const truncated = answers.slice(topN ? 1 : 0).some(cut);
  if (fields.length && truncated) notes.push('Calculated fields sort only the loaded rows.');
  if ((topN || compare) && truncated) notes.push('Row limit reached. Some groups may be missing.');
  const timeDimensions = (main.query().timeDimensions || []).map(td => {
    if (!td.granularity || !Array.isArray(td.dateRange) || !today || !data.length || truncated) return td;
    const key = td.dimension + '.' + td.granularity;
    const end = data.reduce((latest, row) => row[key]?.slice(0,10) > latest ? row[key].slice(0,10) : latest, today);
    return td.dateRange[1].slice(0,10) > end ? { ...td, dateRange: [td.dateRange[0], end + 'T23:59:59.999'] } : td;
  });
  const measures = compare ? expanded.measures.flatMap(m => [m, m + '~previous']) : expanded.measures;
  const response = answer(main);
  const times = answers.map(r => answer(r).lastRefreshTime);
  const annotations = annotation(main, past, members, query, truncated || answers.some(r =>
    r !== main && (query.measures || []).some(m => r !== answers[0] && mask(r, m))));
  Object.assign(annotations.measures, calculated);
  const result = new main.constructor({
    ...response, data, query: { ...main.query(), measures, timeDimensions },
    annotation: annotations,
    lastRefreshTime: times.every(Boolean) ? times.sort()[0] : null,
  });
  result.analysis = {
    fields, label: notes.join(' · '), earlier, pairs, other: topN?.other ? { key: topN.by, value: other } : null,
    query: { ...query, measures }, tableQuery: compare
      ? { ...query, measures: expanded.measures.flatMap(m => [m, m + '~previous', m + '~change']) } : expanded,
  };
  return result;
}
