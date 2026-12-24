import { applySwitchers } from './dashboard/switchQuery.js';

// The model gets a short list of visible field names by tile position.
// Saved filters, expressions, database SQL and report IDs stay in CubeBI.
export function chatFields(tiles, view) {
  const visible = new Set();
  for (const cube of view.cubes || []) {
    if (cube.public === false) continue;
    for (const m of [...(cube.measures || []), ...(cube.dimensions || [])]) {
      if (m.public !== false && m.isVisible !== false && !m.synthetic &&
          /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/.test(m.name) && m.name.length <= 120) visible.add(m.name);
    }
  }
  return tiles.map(({ id, report }) => {
    const saved = report.query;
    if (!saved || saved.sql || report.query_kind === 'sql') return [];
    const { query } = applySwitchers(saved, id, view.switchers, view.choices, view.cubes, view.visible);
    const names = [...(query.measures || []), ...(query.timeDimensions || []).map(td => td.dimension), ...(query.dimensions || [])];
    return [...new Set(names.filter(name => visible.has(name)))].slice(0, 8);
  });
}
