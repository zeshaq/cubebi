import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocument, visit } from 'yaml';

type Fields = Record<string, unknown>;
type Item = { name: string; header: Fields; body: string };
const folders = ['rules', 'certified_queries', 'skills'] as const;
type Folder = typeof folders[number];
export type Config = { state: 'ready'; settings: Fields } & Record<Folder, Item[]>;
type Faults = { state: 'faulty'; faults: string[] };
const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/;
const validName = /^[a-z0-9-]+$/;
const view = /^[a-zA-Z][a-zA-Z0-9_]*$/;
class Fault extends Error {}

function requireThat(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Fault(message);
}

function mapping(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function keys(obj: Fields, allowed: string[], prefix = '') {
  for (const key of Object.keys(obj)) {
    if (allowed.includes(key)) continue;
    const field = /^[a-zA-Z0-9_-]{1,64}$/.test(key) ? key : '(invalid key)';
    throw new Fault(prefix + field + ': unknown key');
  }
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !controls.test(value);
}

function texts(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every(text);
}

function yaml(source: string): Fields {
  const doc = parseDocument(source, { schema: 'core', stringKeys: true, prettyErrors: false });
  requireThat(!doc.errors.length && !doc.warnings.length, 'invalid YAML or repeated key');
  visit(doc, {
    Alias() { throw new Fault('aliases are not allowed'); },
    Node(_key, node, path) {
      requireThat(path.length <= 16 && !node.tag, 'tag or excessive nesting');
    },
  });
  const value: unknown = doc.toJS({ maxAliasCount: 0 });
  requireThat(mapping(value), 'expected a mapping');
  return value;
}

function settings(source: string) {
  const obj = yaml(source);
  requireThat(!('llm' in obj || 'small_llm' in obj), 'configure the model outside agents/ (CUBEBI_AI_MODEL)');
  keys(obj, ['accessible_views', 'suggestions']);
  if ('accessible_views' in obj) {
    requireThat(texts(obj.accessible_views) && obj.accessible_views.every(v => view.test(v)), 'accessible_views: expected view names');
  }
  if ('suggestions' in obj) {
    requireThat(mapping(obj.suggestions), 'suggestions: expected a mapping');
    for (const [name, suggestions] of Object.entries(obj.suggestions)) {
      requireThat(view.test(name) && texts(suggestions) && suggestions.length <= 4, 'suggestions: expected 1–4 questions per view');
    }
  }
  return obj;
}

function entry(folder: Folder, source: string): Item {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source);
  requireThat(match && text(match[2]), 'expected YAML frontmatter and a Markdown body');
  const body = match[2].trim();
  const header = yaml(match[1]!);
  const { name, conditions, description } = header;
  const specific = { rules: 'type', certified_queries: 'user_request', skills: 'title' }[folder];
  keys(header, ['name', specific, 'description', 'conditions']);
  requireThat(text(name) && validName.test(name), 'name: expected lower-case letters, digits and hyphens');
  if (folder === 'rules') {
    requireThat(header.type === 'always' || header.type === 'agent_requested', 'type: expected always or agent_requested');
  } else {
    requireThat(text(header[specific]), specific + ': expected text');
  }
  if (description !== undefined || folder === 'skills' || header.type === 'agent_requested') {
    requireThat(text(description), 'description: expected text');
  }
  if (conditions !== undefined) {
    requireThat(Array.isArray(conditions), 'conditions: expected a list');
    conditions.forEach((c, i) => {
      const prefix = 'conditions[' + i + ']';
      requireThat(mapping(c), prefix + ': expected a mapping');
      keys(c, ['group', 'groups', 'user_attribute', 'values'], prefix + '.');
      const n = Object.keys(c).length;
      requireThat((n === 1 && (text(c.group) || texts(c.groups))) ||
        (n === 2 && c.user_attribute === 'country' && texts(c.values)), prefix + ': invalid condition');
    });
  }
  if (folder === 'certified_queries') {
    const block = /^```json\n([\s\S]+)\n```$/.exec(body);
    requireThat(block, 'expected one fenced JSON query');
    let query: unknown;
    try { query = JSON.parse(block[1]!); } catch { throw new Fault('invalid JSON query'); }
    requireThat(mapping(query) && (texts(query.measures) || texts(query.dimensions)), 'expected a Cube query with measures or dimensions');
  }
  return { name, header, body };
}

function freeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

// Startup only. Report faults without echoing parser diagnostics or file contents.
export function loadAgentConfig(root: string): Config | Faults {
  const faults: string[] = [];
  const result: Config = { state: 'ready', settings: {}, rules: [], certified_queries: [], skills: [] };
  const names = new Set<string>();
  let count = 0;
  let alwaysBytes = 0;

  function inspect(path: string, action: () => void) {
    try { action(); } catch (e) {
      const safe = path.replace(/[^a-zA-Z0-9._/-]/g, '?');
      faults.push('agents' + (safe ? '/' + safe : '') + ': ' + (e instanceof Fault ? e.message : 'cannot read configuration'));
    }
  }

  function read(path: string) {
    requireThat(++count <= 100, 'more than 100 files');
    const file = join(root, path);
    const stat = lstatSync(file);
    requireThat(stat.isFile(), 'expected a regular file');
    requireThat(stat.size <= 16 * 1024, 'file exceeds 16 KiB');
    const source = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file)).replaceAll('\r\n', '\n');
    requireThat(!controls.test(source), 'control character');
    return source;
  }

  inspect('', () => {
    requireThat(lstatSync(root).isDirectory(), 'expected a directory');
    for (const name of readdirSync(root).sort()) {
      if (!['config.yml', ...folders].includes(name)) inspect(name, () => { throw new Fault('unknown entry'); });
    }
    inspect('config.yml', () => { result.settings = settings(read('config.yml')); });
    for (const folder of folders) inspect(folder, () => {
      const dir = join(root, folder);
      requireThat(lstatSync(dir).isDirectory(), 'expected a directory');
      for (const file of readdirSync(dir).sort()) inspect(folder + '/' + file, () => {
        requireThat(file.endsWith('.md'), 'expected a Markdown file');
        const item = entry(folder, read(folder + '/' + file));
        requireThat(!names.has(item.name), 'name: duplicate');
        names.add(item.name);
        if (item.header.type === 'always') {
          alwaysBytes += Buffer.byteLength(item.body);
          requireThat(alwaysBytes <= 40 * 1024, 'always rules exceed 40 KiB');
        }
        result[folder].push(item);
      });
    });
  });
  return freeze(faults.length ? { state: 'faulty' as const, faults } : result);
}
