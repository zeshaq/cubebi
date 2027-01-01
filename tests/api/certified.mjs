// Read the exact files mounted read-only by test-api.sh. The agent's tests
// check metadata, policies and sizes. Keep the expected results independent
// of the queries and never send any expected values to Cube.
import { readdirSync, readFileSync } from 'node:fs';

const examples = new Map([
  ['orders-by-channel.md', { source:'orders', view:'orders_overview', dimension:'channel', measure:'count' }],
  ['revenue-by-city.md', { source:'sales-raw', view:'sales', dimension:'city', measure:'revenue' }],
]);

export function certifiedQueries(root = new URL('../../agents/certified_queries/', import.meta.url)) {
  const files = readdirSync(root, { withFileTypes:true });
  if (!files.length || files.length !== examples.size) throw Error('Update the certified query reference cases');
  return files.map(file => {
    const expected = examples.get(file.name);
    if (!file.isFile() || !expected) throw Error('Missing certified query reference case');
    const source = readFileSync(new URL(encodeURIComponent(file.name),root),'utf8').replaceAll('\r\n','\n').trim();
    const match = /^---\n[\s\S]*?\n---\n\s*```json\n([\s\S]+)\n```$/.exec(source);
    if (!match) throw Error('Missing query in ' + file.name);
    const query = JSON.parse(match[1]);
    const {view,dimension,measure} = expected;
    if (!Array.isArray(query?.measures) || query.measures.length !== 1 || query.measures[0] !== view+'.'+measure ||
        !Array.isArray(query.dimensions) || query.dimensions.length !== 1 || query.dimensions[0] !== view+'.'+dimension) {
      throw Error('Review changed certified query columns in ' + file.name);
    }
    return { file:file.name, query, ...expected };
  });
}

// judgeRows compares grouped values with the database. Also check multiplicity
// so a duplicate group cannot hide a missing result with the same row count.
export function certifiedShape(answer, {dimension,measure}) {
  if (!Array.isArray(answer?.rows)) return ['certified query did not return rows'];
  const keys = new Set();
  for (const row of answer.rows) {
    if (!row || Object.keys(row).length !== 2 || typeof row[dimension] !== 'string' ||
        !row[dimension].trim() || !['string','number'].includes(typeof row[measure]) ||
        !String(row[measure]).trim() || !Number.isFinite(Number(row[measure]))) return ['invalid certified result columns'];
    if (keys.has(row[dimension])) return ['duplicate certified result group'];
    keys.add(row[dimension]);
  }
  return [];
}
