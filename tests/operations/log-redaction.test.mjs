// Source check for task 6.1.6, part 2 of 3: no log call in platform/src or agent/src
// interpolates a secret environment value. The source is read as text only: no network,
// no .env and no secret value is read. A fixed string that only names a key, such as
// the spend.ts limit message, is not a leak.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const SECRET_KEYS = [...new Set([
  'CUBEBI_SMTP_PASSWORD', 'POSTGRES_PASSWORD', 'CUBE_READER_PASSWORD', 'APP_DB_PASSWORD', 'CUBEJS_API_SECRET',
  'CUBEBI_INTERNAL_TOKEN', 'KEYCLOAK_DB_PASSWORD', 'KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD',
  'KEYCLOAK_ADMIN_PASSWORD', 'KEYCLOAK_PLATFORM_CLIENT_SECRET', 'KEYCLOAK_DIRECTORY_CLIENT_SECRET',
  'DEMO_USERS_PASSWORD', 'CUBEBI_SESSION_KEY', 'CUBEBI_FIRST_ADMIN_PASSWORD',
  'KEYCLOAK_DIRECTORY_CLIENT_SECRET', 'AI_AGENT_SECRET', 'ANTHROPIC_API_KEY', 'CUBEBI_OIDC_CLIENT_SECRET',
])];
const SECRET_SET = new Set(SECRET_KEYS);

function isIdentStart(ch) {
  return /[A-Za-z_$]/.test(ch);
}

function readIdentifier(text, start) {
  let end = start + 1;
  while (end < text.length && /[\w$]/.test(text[end])) end++;
  return { word: text.slice(start, end), end };
}

function skipString(text, start) {
  const quote = text[start];
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2;
    } else if (text[i] === quote) {
      return i + 1;
    } else {
      i++;
    }
  }
  return text.length;
}

function skipLineComment(text, start) {
  let i = start + 2;
  while (i < text.length && text[i] !== '\n') i++;
  return i;
}

function skipBlockComment(text, start) {
  let i = start + 2;
  while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
  return Math.min(i + 2, text.length);
}

// Returns the matching close of the call whose '(' is at `open`, skipping strings,
// comments and template-literal text (only interpolation code can hold a paren).
function extractCall(text, open) {
  let depth = 1;
  let i = open + 1;
  const stack = []; // { kind: 'template' } or { kind: 'interp', braces }
  while (i < text.length && depth > 0) {
    const top = stack.at(-1);
    if (top?.kind === 'template') {
      if (text[i] === '\\') {
        i += 2;
      } else if (text[i] === '`') {
        stack.pop();
        i++;
      } else if (text[i] === '$' && text[i + 1] === '{') {
        stack.push({ kind: 'interp', braces: 1 });
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    if (text[i] === '/' && text[i + 1] === '/') {
      i = skipLineComment(text, i);
    } else if (text[i] === '/' && text[i + 1] === '*') {
      i = skipBlockComment(text, i);
    } else if (text[i] === "'" || text[i] === '"') {
      i = skipString(text, i);
    } else if (text[i] === '`') {
      stack.push({ kind: 'template' });
      i++;
    } else if (top?.kind === 'interp' && text[i] === '{') {
      top.braces++;
      i++;
    } else if (top?.kind === 'interp' && text[i] === '}') {
      top.braces--;
      if (top.braces === 0) stack.pop();
      i++;
    } else {
      if (text[i] === '(') depth++;
      else if (text[i] === ')') depth--;
      i++;
    }
  }
  if (depth > 0) return { args: text.slice(open + 1), end: text.length };
  return { args: text.slice(open + 1, i - 1), end: i };
}

function consoleCalls(text) {
  const calls = [];
  let i = 0;
  const stack = [];
  while (i < text.length) {
    const top = stack.at(-1);
    if (top?.kind === 'template') {
      if (text[i] === '\\') {
        i += 2;
      } else if (text[i] === '`') {
        stack.pop();
        i++;
      } else if (text[i] === '$' && text[i + 1] === '{') {
        stack.push({ kind: 'interp', braces: 1 });
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    if (text[i] === '/' && text[i + 1] === '/') {
      i = skipLineComment(text, i);
    } else if (text[i] === '/' && text[i + 1] === '*') {
      i = skipBlockComment(text, i);
    } else if (text[i] === "'" || text[i] === '"') {
      i = skipString(text, i);
    } else if (text[i] === '`') {
      stack.push({ kind: 'template' });
      i++;
    } else if (top?.kind === 'interp' && text[i] === '{') {
      top.braces++;
      i++;
    } else if (top?.kind === 'interp' && text[i] === '}') {
      top.braces--;
      if (top.braces === 0) stack.pop();
      i++;
    } else if (isIdentStart(text[i])) {
      const { word, end } = readIdentifier(text, i);
      if (word === 'console') {
        const match = /^console\s*\.\s*(log|info|warn|error)\s*\(/.exec(text.slice(i));
        if (match) {
          const open = i + match[0].length - 1;
          const call = extractCall(text, open);
          calls.push({ method: match[1], args: call.args, index: i });
          i = call.end;
          continue;
        }
      }
      i = end;
    } else {
      i++;
    }
  }
  return calls;
}

// Secret key names found in code (including template interpolations) of one call's
// arguments. Fixed string and template-literal text is skipped, so naming a key in
// prose is not flagged; process.env itself, with no member, is flagged as well.
function callViolations(args) {
  const found = new Set();
  let i = 0;
  const stack = [];
  while (i < args.length) {
    const top = stack.at(-1);
    if (top?.kind === 'template') {
      if (args[i] === '\\') {
        i += 2;
      } else if (args[i] === '`') {
        stack.pop();
        i++;
      } else if (args[i] === '$' && args[i + 1] === '{') {
        stack.push({ kind: 'interp', braces: 1 });
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    if (args[i] === '/' && args[i + 1] === '/') {
      i = skipLineComment(args, i);
    } else if (args[i] === '/' && args[i + 1] === '*') {
      i = skipBlockComment(args, i);
    } else if (args[i] === "'" || args[i] === '"') {
      i = skipString(args, i);
    } else if (args[i] === '`') {
      stack.push({ kind: 'template' });
      i++;
    } else if (top?.kind === 'interp' && args[i] === '{') {
      top.braces++;
      i++;
    } else if (top?.kind === 'interp' && args[i] === '}') {
      top.braces--;
      if (top.braces === 0) stack.pop();
      i++;
    } else if (isIdentStart(args[i])) {
      const { word, end } = readIdentifier(args, i);
      if (SECRET_SET.has(word)) found.add(word);
      if (word === 'process') {
        const match = /^process\s*\.\s*env(?![\w$])/.exec(args.slice(i));
        if (match) {
          const after = i + match[0].length;
          let j = after;
          while (j < args.length && /\s/.test(args[j])) j++;
          if (args[j] !== '.' && args[j] !== '[') {
            found.add('process.env');
          } else if (args[j] === '[') {
            let k = j + 1;
            while (k < args.length && /\s/.test(args[k])) k++;
            if (args[k] === "'" || args[k] === '"' || args[k] === '`') {
              const stop = skipString(args, k);
              if (SECRET_SET.has(args.slice(k + 1, stop - 1))) found.add(args.slice(k + 1, stop - 1));
            }
          }
          i = after;
          continue;
        }
      }
      i = end;
    } else {
      i++;
    }
  }
  return [...found];
}

function sourceFiles() {
  const roots = [
    ['platform/src/', new URL('../../platform/src/', import.meta.url)],
    ['agent/src/', new URL('../../agent/src/', import.meta.url)],
  ];
  return roots.flatMap(([label, root]) =>
    readdirSync(root, { recursive: true }).sort()
      .filter((name) => /\.(?:ts|mjs)$/.test(name))
      .map((name) => ({ label: label + name, url: new URL(name, root) })));
}

function offenders() {
  return sourceFiles().flatMap(({ label, url }) => {
    const text = readFileSync(url, 'utf8');
    return consoleCalls(text).flatMap((call) => {
      const reasons = callViolations(call.args);
      if (!reasons.length) return [];
      const line = text.slice(0, call.index).split('\n').length;
      return reasons.map((reason) => `${label}: console.${call.method} at line ${line}: ${reason}`);
    });
  });
}

const violations = (text) => consoleCalls(text).flatMap((call) => callViolations(call.args));

test('no console call in platform/src or agent/src interpolates a secret environment value', () => {
  const files = sourceFiles();
  assert.ok(files.length > 0, 'source files were found');
  assert.ok(files.some((f) => f.label === 'platform/src/spend.ts'), 'platform/src/spend.ts was scanned');
  assert.ok(files.some((f) => f.label === 'agent/src/main.ts'), 'agent/src/main.ts was scanned');
  assert.deepEqual(offenders(), []);
});

test('the search finds process.env reads of secret keys, including multi-line calls', () => {
  assert.deepEqual(violations('console.log(process.env.POSTGRES_PASSWORD)'), ['POSTGRES_PASSWORD']);
  assert.deepEqual(violations("console.warn(\n  process.env.CUBEJS_API_SECRET,\n)"), ['CUBEJS_API_SECRET']);
  assert.deepEqual(violations("console.error(process.env['CUBEBI_SESSION_KEY'])"), ['CUBEBI_SESSION_KEY']);
  assert.deepEqual(violations('console.info(process.env.KEYCLOAK_DIRECTORY_CLIENT_SECRET)'), ['KEYCLOAK_DIRECTORY_CLIENT_SECRET']);
});

test('the search finds template placeholders and bare arguments named for a secret key', () => {
  assert.deepEqual(violations('console.log(`secret: ${ANTHROPIC_API_KEY}`)'), ['ANTHROPIC_API_KEY']);
  assert.deepEqual(violations('console.log(`secret: ${process.env.AI_AGENT_SECRET}`)'), ['AI_AGENT_SECRET']);
  assert.deepEqual(violations('console.error(`missing ${CUBEBI_OIDC_CLIENT_SECRET}`)'), ['CUBEBI_OIDC_CLIENT_SECRET']);
  assert.deepEqual(violations('console.log(CUBEBI_INTERNAL_TOKEN)'), ['CUBEBI_INTERNAL_TOKEN']);
});

test('the search finds process.env itself passed to console, directly or serialised', () => {
  assert.deepEqual(violations('console.log(process.env)'), ['process.env']);
  assert.deepEqual(violations('console.error(JSON.stringify(process.env))'), ['process.env']);
  assert.deepEqual(violations('console.warn(JSON.stringify(process.env, null, 2))'), ['process.env']);
});

test('the search does not flag fixed strings that only name a key, or non-secret reads', () => {
  assert.deepEqual(violations("console.error('Invalid CUBEBI_AI_LIMIT_USER_DAY_USD or CUBEBI_AI_LIMIT_MONTH_USD. AI spending is blocked.')"), []);
  assert.deepEqual(violations("console.warn('AI disabled because AI_AGENT_SECRET is missing or invalid')"), []);
  assert.deepEqual(violations("console.log('POSTGRES_PASSWORD is missing')"), []);
  assert.deepEqual(violations('console.log(`POSTGRES_PASSWORD is missing`)'), []);
  assert.deepEqual(violations('console.log(process.env.AI_ENABLED, process.env.CUBEBI_AI_ROW_CAP)'), []);
});

test('the search does not flag secret reads outside console calls or in comments', () => {
  assert.deepEqual(violations('const password = process.env.POSTGRES_PASSWORD;'), []);
  assert.deepEqual(violations('// console.log(process.env.POSTGRES_PASSWORD)'), []);
  assert.deepEqual(violations("const note = 'console.log(process.env.POSTGRES_PASSWORD)';"), []);
});
