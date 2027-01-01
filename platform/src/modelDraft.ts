import { isDeepStrictEqual } from 'node:util';
import { isAlias, isCollection, isPair, isScalar, parseDocument, stringify, visit } from 'yaml';

type Fields = Record<string, unknown>;
type Include = { name: string; alias?: string };

const maxBytes = 64 * 1024;
const invalidYaml = 'Use one valid YAML document without duplicate keys, directives, tags, anchors or aliases.';
const invalidShape =
  'Keep the original single view, cube paths, prefixes, policies and all other fixed fields unchanged.';
const invalidIncludes =
  'Keep includes in their original cube and order. Only remove, restore or alias original members.';
const protectedMember = 'Keep every policy member and its original alias. Do not reuse policy names.';

function fields(value: unknown): Fields {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(invalidShape);
  }
  return value as Fields;
}

function checkSize(text: string): void {
  if (typeof text !== 'string' || Buffer.byteLength(text) > maxBytes) {
    throw new Error('Keep the view YAML under 64 KiB.');
  }
}

function parseModel(text: string): Fields {
  checkSize(text);
  let model: unknown;
  try {
    if (/^\uFEFF?%/m.test(text)) throw new Error();
    const doc = parseDocument(text, { prettyErrors: false, strict: true, uniqueKeys: true });
    if (doc.errors.length || doc.warnings.length) throw new Error();

    // Inspect the tree before converting keys or resolving any references.
    let count = 0;
    visit(doc, (_key, node, path) => {
      if (++count > 4096 || path.length > 32 || isAlias(node)) throw new Error();
      if ((isScalar(node) || isCollection(node)) && (node.tag || node.anchor)) throw new Error();
      if (
        isPair(node) &&
        (!isScalar(node.key) ||
          typeof node.key.value !== 'string' ||
          ['<<', '__proto__', 'constructor', 'prototype'].includes(node.key.value))
      ) {
        throw new Error();
      }
    });
    model = doc.toJS({ maxAliasCount: 0 });
  } catch {
    // Parser diagnostics may contain source text.
    throw new Error(invalidYaml);
  }
  return fields(model);
}

function singleView(model: Fields): Fields {
  if (!Array.isArray(model.views) || model.views.length !== 1) throw new Error(invalidShape);
  return fields(model.views[0]);
}

function displayText(value: unknown, key: string): string {
  if (key === 'description' && typeof value === 'string' && (value.length < 20 || value.length > 200)) {
    throw new Error('Use a description of 20 to 200 characters.');
  }
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    (key === 'description' && /\bwww\.|\bmailto:/i.test(value)) ||
    (key === 'title' && value.length > 160) ||
    !/^[\p{L}\p{M}\p{N} .,:!?&'()%_/-]+$/u.test(value) ||
    /--|\/\/|\w\(|\b(?:select|union|insert|delete|drop|alter|create|execute|update|truncate)\b/i.test(value)
  ) {
    throw new Error(
      'Use short, single-line plain text without code or templates (title up to 160 characters, description 20 to 200).',
    );
  }
  return value;
}

function identifier(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[a-z][a-z0-9_]{0,62}$/.test(value) ||
    value === 'constructor' ||
    value === 'prototype'
  ) {
    throw new Error(
      'Use a lowercase letter followed by lowercase letters, digits or underscores, up to 63 characters.',
    );
  }
  return value;
}

function include(value: unknown): Include {
  if (typeof value === 'string') return { name: identifier(value) };
  const entry = fields(value);
  const alias = identifier(entry.alias);
  // These names require quotes in YAML and would be misread as the
  // original member by the offline evaluation reader.
  if (['true', 'false', 'null'].includes(alias)) throw new Error('Use an alias other than true, false or null.');
  return { name: identifier(entry.name), alias };
}

function exposed(entry: Include): string {
  return entry.alias ?? entry.name;
}

// Include nested filters, qualified names and references inside policy expressions.
function collectReferences(value: unknown, names: Set<string>): void {
  if (typeof value === 'string') {
    for (const token of value.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) ?? []) names.add(token);
  } else if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) collectReferences(child, names);
  }
}

function cubes(view: Fields): Fields[] {
  if (!Array.isArray(view.cubes) || !view.cubes.length) throw new Error(invalidShape);
  return view.cubes.map(fields);
}

function includes(cube: Fields): Include[] {
  // Automatic prefixing changes the public name and is outside this editor's model.
  if ((cube.prefix !== undefined && cube.prefix !== false) || !Array.isArray(cube.includes)) {
    throw new Error(invalidShape);
  }
  return cube.includes.map(include);
}

// The offline readers require inline include lists. Use the bundled document
// for policy comments and layout. Only copy validated values from the editor.
function formatExport(original: string, model: Fields): string {
  const doc = parseDocument(original);
  const view = singleView(model);
  for (const key of ['title', 'description']) {
    if (Object.hasOwn(view, key)) doc.setIn(['views', 0, key], view[key]);
  }
  cubes(view).forEach((cube, index) => {
    if (!Array.isArray(cube.includes)) throw new Error(invalidShape);
    const list = doc.createNode(cube.includes);
    list.flow = true;
    doc.setIn(['views', 0, 'cubes', index, 'includes'], list);
  });
  const yaml = doc.toString({ lineWidth: 0, flowCollectionPadding: false });
  if (!isDeepStrictEqual(parseModel(yaml), model)) throw new Error(invalidShape);
  return yaml;
}

export function validateModelDraft(
  original: string,
  proposed: string,
): {
  yaml: string;
  exportYaml: string;
  removed: string[];
  added: string[];
  previewMembers: { draft: string; live: string }[];
} {
  const template = parseModel(original);
  const draft = parseModel(proposed);
  const view = singleView(template);
  const edit = singleView(draft);
  const viewName = identifier(view.name);
  for (const key of ['title', 'description']) {
    if (Object.hasOwn(view, key) || Object.hasOwn(edit, key)) {
      view[key] = displayText(edit[key], key);
    }
  }

  const sources = cubes(view);
  const edits = cubes(edit);
  if (sources.length !== edits.length) throw new Error(invalidShape);
  const originals = sources.map(includes);
  const before = new Set(originals.flat().map(exposed));
  const after = new Set<string>();
  const previewMembers: { draft: string; live: string }[] = [];
  const protectedNames = new Set<string>();
  collectReferences(view.access_policy, protectedNames);

  sources.forEach((cube, index) => {
    const proposedIncludes = includes(edits[index]!);
    const rebuilt: (string | Include)[] = [];
    let next = 0;
    for (const member of originals[index]!) {
      const candidate = proposedIncludes[next];
      const locked = protectedNames.has(member.name) || protectedNames.has(exposed(member));
      if (!candidate || candidate.name !== member.name) {
        if (locked) throw new Error(protectedMember);
        continue;
      }
      next++;
      const name = exposed(candidate);
      if (candidate.alias !== member.alias && (locked || protectedNames.has(name))) {
        throw new Error(protectedMember);
      }
      // Reserve even removed names so an existing reference cannot silently change meaning.
      if (after.has(name) || (name !== exposed(member) && before.has(name))) {
        throw new Error("Use unique member names across the view. Do not reuse another member's original name.");
      }
      after.add(name);
      // Pair the approved draft label with the original public name. The underlying
      // cube field can have a different name and must never be used for a preview.
      previewMembers.push({ draft: `${viewName}.${name}`, live: `${viewName}.${exposed(member)}` });
      rebuilt.push(candidate.alias === undefined ? member.name : { name: member.name, alias: candidate.alias });
    }
    if (next !== proposedIncludes.length) throw new Error(invalidIncludes);
    if (!rebuilt.length) throw new Error('Keep at least one member in each join path.');
    cube.includes = rebuilt;
  });

  // Every field outside the edits above must still match, including keys inside includes.
  if (!isDeepStrictEqual(template, draft)) throw new Error(invalidShape);
  const yaml = stringify(template, { lineWidth: 0 });
  checkSize(yaml);
  const difference = (left: Set<string>, right: Set<string>) =>
    [...left].filter((name) => !right.has(name)).map((name) => `${viewName}.${name}`);
  return {
    yaml,
    exportYaml: formatExport(original, template),
    removed: difference(before, after),
    added: difference(after, before),
    previewMembers,
  };
}
