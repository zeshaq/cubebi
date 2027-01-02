export const kinds = { measures: 'Measures', dimensions: 'Dimensions', segments: 'Segments' };

const includes = (value, needle) => String(value ?? '').toLowerCase().includes(needle);

// A match on the view describes the whole collection. Count only members that
// match independently, and apply the same filters to the expandable remainder.
export function searchModel(views, { search, kind, usedOnly, uses }) {
  const needle = search.trim().toLowerCase();
  const results = [];
  let count = 0;
  for (const view of views) {
    const byView = needle && [view.name, view.title, view.description].some(value => includes(value, needle));
    const groups = [], related = [];
    let extra = 0;
    for (const [key, title] of Object.entries(kinds)) {
      if (kind && kind !== key) continue;
      const names = [], descriptions = [], others = [];
      for (const member of view[key] || []) {
        if (usedOnly && uses && !uses.has(member.name)) continue;
        const name = needle.includes('.') ? member.name : member.name.split('.').at(-1);
        if (!needle || includes(name, needle) || includes(member.shortTitle || member.title, needle)) names.push(member);
        else if (includes(member.description, needle)) descriptions.push(member);
        else if (byView) others.push(member);
      }
      const list = names.concat(descriptions);
      if (list.length) groups.push({ title, list });
      if (others.length) related.push({ title, list: others });
      count += list.length;
      extra += others.length;
    }
    if (groups.length || extra) results.push({ view, groups, related, extra });
  }
  // Keep catalogue order within each set.
  results.sort((a, b) => Number(!a.groups.length) - Number(!b.groups.length));
  return { results, count, needle };
}
