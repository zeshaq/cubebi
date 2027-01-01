// Keep quoted names distinct from keywords. Stop on unfamiliar syntax rather
// than resuming inside a literal or another query.
function tokenize(sql: string): string[] {
  const token =
    /\s+|--[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'\\])*'|"(?:""|[^"])+"|:[a-z_]\w*|[a-z_]\w*|\d+(?:\.\d+)?|[(),.;+*/%=<>!-]/iy;
  const words: string[] = [];
  for (let i = 0; i < sql.length;) {
    token.lastIndex = i;
    const part = token.exec(sql)?.[0];
    if (!part) return [];
    if (sql.startsWith('/*', i) && (!part.endsWith('*/') || part.includes('/*', 2))) return [];
    i = token.lastIndex;
    if (/^\s|^--|^\/\*/.test(part)) continue;
    words.push(part.startsWith('"') ? part : part.startsWith("'") ? '?' : part.toLowerCase());
  }
  if (words.at(-1) === ';') words.pop();
  return words;
}

const keywords = new Set(
  'select distinct all from as where and or not in is null true false like ilike between group by having order asc desc nulls first last limit offset case when then else end'.split(
    ' ',
  ),
);

function name(word: string | undefined): string | undefined {
  if (!word || keywords.has(word)) return;
  if (word.startsWith('"')) return word.slice(1, -1).replaceAll('""', '"');
  if (/^[a-z_]/.test(word)) return word;
}

function precedesAlias(word: string): boolean {
  // An implicit alias follows a completed expression, including a literal or parameter.
  return ['as', ')', 'end', '?', 'true', 'false', 'null'].includes(word) || !!name(word) || /^[:\d]/.test(word);
}

/** Advisory only. A missing hint never rules out an impact. */
export function sqlMemberHints(sql: unknown, removed: readonly string[]): string[] {
  // Match MAX_SQL_LENGTH on saved Semantic SQL and reject larger legacy values.
  if (typeof sql !== 'string' || sql.length > 8192 || !removed.length) return [];
  const words = tokenize(sql);
  const from = words.indexOf('from');
  const view = name(words[from + 1]);
  if (words[0] !== 'select' || from < 2 || !view) return [];

  let depth = 0;
  for (const word of words.slice(1)) {
    if (/^(select|join|union|intersect|except|;)$/.test(word)) return [];
    if (word === '(') depth++;
    if (word === ')') depth--;
    if (depth < 0) return [];
    if (word === 'from' && depth) return [];
  }
  if (depth || words.lastIndexOf('from') !== from) return [];

  let tail = from + 2;
  const explicit = words[tail] === 'as';
  if (explicit) tail++;
  const alias = name(words[tail]);
  if (explicit && !alias) return [];
  if (alias) tail++;
  if (tail < words.length && !/^(where|group|having|order|limit|offset)$/.test(words[tail] ?? '')) return [];

  const aliases = new Set<string>();
  const candidates = new Set<string>();
  let inOrdering = false;
  for (let i = 1; i < words.length; i++) {
    if (i === from) {
      i = tail - 1;
      continue;
    }
    if (i >= tail && (words[i] === 'group' || words[i] === 'order') && words[i + 1] === 'by') inOrdering = true;
    if (words[i] === 'having') inOrdering = false;
    const member = name(words[i]);
    if (!member || words[i + 1] === '(' || words[i + 1] === '.') continue;
    const prev = words[i - 1] ?? '';
    if (prev === '.') {
      if (name(words[i - 2]) !== (alias ?? view) || words[i - 3] === '.') continue;
    } else if (i < from && precedesAlias(prev)) {
      aliases.add(member);
      continue;
    } else if (inOrdering && aliases.has(member)) {
      continue;
    }
    candidates.add(view + '.' + member);
  }
  return [...new Set(removed.filter((member) => candidates.has(member)))].sort();
}
