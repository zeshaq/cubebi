import type { Config } from './config.js';
import { applicableItems } from './rules.js';
import { editableChart } from './chart.js';

type Identity = { groups: string[]; country: string | null };
const stopwords = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'been',
  'being',
  'but',
  'by',
  'can',
  'could',
  'did',
  'do',
  'does',
  'each',
  'every',
  'for',
  'from',
  'how',
  'if',
  'in',
  'is',
  'it',
  'its',
  'may',
  'might',
  'must',
  'no',
  'not',
  'of',
  'on',
  'or',
  'shall',
  'should',
  'so',
  'some',
  'than',
  'that',
  'the',
  'then',
  'this',
  'to',
  'was',
  'what',
  'when',
  'where',
  'which',
  'who',
  'whom',
  'why',
  'will',
  'with',
  'would',
  'show',
  'many',
  'please',
]);

function normalise(token: string): string {
  if (token.length > 4 && token.endsWith('ies')) return token.slice(0, -3) + 'y';
  if (
    token.length > 3 &&
    token.endsWith('s') &&
    !token.endsWith('ss') &&
    !token.endsWith('us') &&
    !token.endsWith('is')
  ) {
    return token.slice(0, -1);
  }
  return token;
}

function tokens(text: string): Set<string> {
  const result = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (!raw || stopwords.has(raw)) continue;
    result.add(normalise(raw));
  }
  return result;
}

function overlap(wanted: Set<string>, candidate: Set<string>): number {
  let count = 0;
  for (const token of candidate) if (wanted.has(token)) count++;
  return count;
}

// Only render simple single-view projections. Never drop filters, ordering,
// time ranges or limits to manufacture a simpler SQL example.
function projection(query: Record<string, unknown>, dimensions: string[], measures: string[]) {
  if (Object.keys(query).some((key) => !['dimensions', 'measures'].includes(key))) return undefined;
  const column = (name: string) => name.split('.')[1]!;
  const columns = [...dimensions.map(column), ...measures.map((name) => 'MEASURE(' + column(name) + ')')];
  const view = (dimensions[0] ?? measures[0])!.split('.')[0];
  if ([...dimensions,...measures].some(name => name.split('.')[0] !== view)) return undefined;
  const group = dimensions.length ? ' GROUP BY ' + dimensions.map((_, i) => i + 1).join(', ') : '';
  return 'SELECT ' + columns.join(', ') + ' FROM ' + view + group;
}

export function findExamples(config: Config, identity: Identity, question: string, visible: string[]) {
  const words = tokens(question);
  // A matching metric alone can encourage a wrong breakdown. When the
  // question explicitly names the grain, omit examples grouped elsewhere.
  // Sorting and comparisons such as "increased by 10%" do not name a grain.
  const clause = question.replace(/\b(?:sort(?:ed)?|order(?:ed)?|rank(?:ed)?|increased?|decreased?)\s+by\b/giu, ';');
  const by = /\bby\s+([^?!.;]+)/iu.exec(clause)?.[1];
  const breakdown = by && tokens(by);
  const allowed = new Set(visible);
  if (!words.size || !allowed.size) return [];
  const candidates = applicableItems(config.certified_queries, identity).flatMap((item) => {
    const userRequest = item.header.user_request;
    if (typeof userRequest !== 'string') return [];
    const score = overlap(words, tokens(userRequest));
    const descriptionScore = overlap(words, tokens(String(item.header.description ?? '')));
    if (!score && !descriptionScore) return [];
    const json = /^```json\n([\s\S]+)\n```$/.exec(item.body)?.[1];
    if (!json) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      return [];
    }
    // The chart validator also requires filter/order keys to belong to the
    // projection and checks the structure of all supported Cube clauses.
    const chart = editableChart(parsed);
    if (!chart) return [];
    const query = chart.query;
    const dimensions = (query.dimensions ?? []) as string[];
    const measures = (query.measures ?? []) as string[];
    const time = (query.timeDimensions ?? []) as { dimension: string; granularity: string }[];
    if ([...dimensions, ...measures, ...time.map((t) => t.dimension)].some((member) => !allowed.has(member))) return [];
    if (breakdown && breakdown.size) {
      if (dimensions.some(name => !overlap(breakdown, tokens(name.split('.')[1]!)))) return [];
      if (time.some(({ granularity }) => !breakdown.has(granularity))) return [];
    }
    const sql = projection(query, dimensions, measures);
    const example = { name: item.name, userRequest, query, ...(sql && { sql }) };
    return [{ score, descriptionScore, example }];
  });
  const examples = [];
  let bytes = 0;
  for (const { example } of candidates.sort((a, b) => b.score - a.score || b.descriptionScore - a.descriptionScore)) {
    const size = Buffer.byteLength(JSON.stringify(example));
    if (bytes + size > 12288) continue;
    examples.push(example);
    bytes += size;
    if (examples.length === 3) break;
  }
  return examples;
}
