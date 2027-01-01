import { isDeepStrictEqual } from 'node:util';
import { isAlias, isCollection, isNode, isPair, isScalar, parseDocument, stringify, visit } from 'yaml';

type Fields = Record<string, unknown>;
type Include = { name: string; alias?: string };
type Problem = (message: string, ...path: (string | number)[]) => Error;
const generic: Problem = (message) => new Error(message);

const maxBytes = 64 * 1024;
const invalidYaml = 'Use one valid YAML document without duplicate keys, directives, tags, anchors or aliases.';
const invalidShape =
  'Keep the original single view, cube paths, prefixes, policies and all other fixed fields unchanged.';
const invalidIncludes =
  'Keep includes in their original cube and order. Only remove, restore or alias original members.';
const duplicateMember = "Use unique member names across the view. Do not reuse another member's original name.";
const protectedMember = 'Keep every policy member and its original alias. Do not reuse policy names.';

function at(problem: Problem, ...base: (string | number)[]): Problem {
  return (message, ...path) => problem(message, ...base, ...path);
}

function fields(value: unknown, problem: Problem = generic): Fields {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw problem(invalidShape);
  }
  return value as Fields;
}

function checkSize(text: string): void {
  if (typeof text !== 'string' || Buffer.byteLength(text) > maxBytes) {
    throw new Error('Keep the view YAML under 64 KiB.');
  }
}

function draftError(message: string, text: string, offset?: number): Error {
  if (offset === undefined || !Number.isInteger(offset) || offset < 0 || offset > text.length) {
    return new Error(message);
  }
  // YAML offsets and JS string indices both count UTF-16 code units.
  const lines = text.slice(0, offset).split(/\r\n?|\n/);
  return new Error(`Line ${lines.length}, column ${lines[lines.length - 1]!.length + 1}. ${message}`);
}

function parseModel(text: string, submitted = false) {
  checkSize(text);
  let model: unknown;
  let problem: Problem = generic;
  let offset: number | undefined;
  let syntax = invalidYaml;
  function reject(at?: number): never {
    offset = at;
    throw new Error();
  }
  try {
    const directive = /^\uFEFF?%/m.exec(text);
    if (directive) reject(directive.index + directive[0].length - 1);
    const doc = parseDocument(text, { prettyErrors: false, strict: true, uniqueKeys: true });
    const issue = doc.errors[0] ?? doc.warnings[0];
    if (issue) {
      // Only our own wording may cross the HTTP boundary. In particular, a
      // duplicate key, a tag or an escape can include private draft text.
      switch (issue.code) {
        case 'DUPLICATE_KEY':
          syntax = 'Duplicate key. Keep just one entry with this name.';
          break;
        case 'TAB_AS_INDENT':
          syntax = 'Use spaces for YAML indentation. Remove the tab.';
          break;
        case 'BAD_INDENT':
          // This code also covers an unfinished flow collection at EOF.
          syntax = 'Use valid YAML. Check indentation and closing brackets or braces.';
          break;
        case 'MULTIPLE_DOCS':
          syntax = 'Use a single YAML document for this view.';
          break;
        case 'BAD_DQ_ESCAPE':
          syntax = 'Check the escape sequence in the double-quoted value.';
          break;
      }
      reject(issue.pos[0]);
    }

    // Inspect the tree before converting keys or resolving any references.
    let count = 0;
    visit(doc, (_key, node, path) => {
      if (++count > 4096 || path.length > 32) reject();
      if (isAlias(node)) reject(node.range?.[0]);
      if ((isScalar(node) || isCollection(node)) && (node.tag || node.anchor)) {
        // Node ranges start after properties. Include an adjacent tag or anchor.
        const start = node.range?.[0];
        if (start === undefined) reject();
        const before = text.slice(0, start).trimEnd();
        const line = before.slice(before.lastIndexOf('\n') + 1);
        const property = /(?:^|[\s,[{])([!&][^\s,[{]*)$/.exec(line);
        reject(property && !line.includes('#') ? before.length - property[1]!.length : start);
      }
      if (
        isPair(node) &&
        (!isScalar(node.key) ||
          typeof node.key.value !== 'string' ||
          ['<<', '__proto__', 'constructor', 'prototype'].includes(node.key.value))
      ) {
        reject(isNode(node.key) ? node.key.range?.[0] : undefined);
      }
    });
    model = doc.toJS({ maxAliasCount: 0 });
    if (submitted) {
      problem = (message, ...path) => {
        const node = doc.getIn(path, true);
        return draftError(message, text, isNode(node) ? node.range?.[0] : undefined);
      };
    }
  } catch {
    // Parser diagnostics may contain source text.
    throw submitted ? draftError(syntax, text, offset) : new Error(invalidYaml);
  }
  return { model: fields(model, problem), problem };
}

function singleView(model: Fields, problem: Problem = generic): Fields {
  if (!Array.isArray(model.views) || model.views.length !== 1) throw problem(invalidShape, 'views');
  return fields(model.views[0], at(problem, 'views', 0));
}

function displayText(value: unknown, key: string, problem: Problem): string {
  if (key === 'description' && typeof value === 'string' && (value.length < 20 || value.length > 200)) {
    throw problem('Use a description of 20 to 200 characters.', key);
  }
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    (key === 'description' && /\bwww\.|\bmailto:/i.test(value)) ||
    (key === 'title' && value.length > 160) ||
    !/^[\p{L}\p{M}\p{N} .,:!?&'()%_/-]+$/u.test(value) ||
    /--|\/\/|\w\(|\b(?:select|union|insert|delete|drop|alter|create|execute|update|truncate)\b/i.test(value)
  ) {
    throw problem(
      'Use short, single-line plain text without code or templates (title up to 160 characters, description 20 to 200).',
      key,
    );
  }
  return value;
}

function identifier(value: unknown, problem: Problem = generic): string {
  if (
    typeof value !== 'string' ||
    !/^[a-z][a-z0-9_]{0,62}$/.test(value) ||
    value === 'constructor' ||
    value === 'prototype'
  ) {
    throw problem('Use a lowercase letter followed by lowercase letters, digits or underscores, up to 63 characters.');
  }
  return value;
}

function include(value: unknown, problem: Problem): Include {
  if (typeof value === 'string') return { name: identifier(value, problem) };
  const entry = fields(value, problem);
  const aliasProblem = at(problem, 'alias');
  const alias = identifier(entry.alias, aliasProblem);
  // These names require quotes in YAML and would be misread as the
  // original member by the offline evaluation reader.
  if (['true', 'false', 'null'].includes(alias)) throw aliasProblem('Use an alias other than true, false or null.');
  return { name: identifier(entry.name, at(problem, 'name')), alias };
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

function cubes(view: Fields, problem: Problem = generic): Fields[] {
  if (!Array.isArray(view.cubes) || !view.cubes.length) throw problem(invalidShape, 'cubes');
  return view.cubes.map((cube, index) => fields(cube, at(problem, 'cubes', index)));
}

function includes(cube: Fields, problem: Problem = generic): Include[] {
  // Automatic prefixing changes the public name and is outside this editor's model.
  if (cube.prefix !== undefined && cube.prefix !== false) throw problem(invalidShape, 'prefix');
  if (!Array.isArray(cube.includes)) throw problem(invalidShape, 'includes');
  return cube.includes.map((value, index) => include(value, at(problem, 'includes', index)));
}

// Keep the bundled comments and folded text intact. A full serialization
// can reflow unrelated metadata and make an unchanged view look different.
// Only the known, validated values below may replace an original node.
function formatExport(original: string, model: Fields): string {
  const doc = parseDocument(original);
  const view = singleView(model);
  const changes: { start: number; end: number; text: string }[] = [];
  let inline = true;

  function update(path: (string | number)[], value: unknown) {
    const current = doc.getIn(path, true);
    if (
      !isNode(current) ||
      !current.range ||
      (isCollection(current) && !current.flow) ||
      (isScalar(current) && (current.type === 'BLOCK_FOLDED' || current.type === 'BLOCK_LITERAL'))
    ) {
      // Use the document writer for a new property or a block-style input.
      inline = false;
    } else if (!isDeepStrictEqual(current.toJSON(), value)) {
      const [start, end] = current.range;
      const text = stringify(value, {
        lineWidth: 0,
        collectionStyle: Array.isArray(value) ? 'flow' : 'any',
        flowCollectionPadding: false,
      }).trimEnd();
      changes.push({ start, end, text });
    }
    const node = doc.createNode(value);
    if (isCollection(node)) node.flow = true;
    doc.setIn(path, node);
  }

  for (const key of ['title', 'description']) {
    if (Object.hasOwn(view, key)) update(['views', 0, key], view[key]);
  }
  cubes(view).forEach((cube, index) => {
    if (!Array.isArray(cube.includes)) throw new Error(invalidShape);
    update(['views', 0, 'cubes', index, 'includes'], cube.includes);
  });

  let yaml = original;
  if (inline) {
    for (const { start, end, text } of changes.sort((a, b) => b.start - a.start)) {
      yaml = yaml.slice(0, start) + text + yaml.slice(end);
    }
  } else {
    yaml = doc.toString({ lineWidth: 0, flowCollectionPadding: false });
  }
  if (!isDeepStrictEqual(parseModel(yaml).model, model)) throw new Error(invalidShape);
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
  const template = parseModel(original).model;
  const { model: draft, problem } = parseModel(proposed, true);
  const view = singleView(template);
  const edit = singleView(draft, problem);
  const viewProblem = at(problem, 'views', 0);
  const viewName = identifier(view.name);
  for (const key of ['title', 'description']) {
    if (Object.hasOwn(view, key) || Object.hasOwn(edit, key)) {
      view[key] = displayText(edit[key], key, viewProblem);
    }
  }

  const sources = cubes(view);
  const edits = cubes(edit, viewProblem);
  if (sources.length !== edits.length) throw new Error(invalidShape);
  const originals = sources.map((cube) => includes(cube));
  const before = new Set(originals.flat().map(exposed));
  const after = new Set<string>();
  const previewMembers: { draft: string; live: string }[] = [];
  const protectedNames = new Set<string>();
  collectReferences(view.access_policy, protectedNames);

  sources.forEach((cube, index) => {
    const cubeProblem = at(viewProblem, 'cubes', index);
    const proposedIncludes = includes(edits[index]!, cubeProblem);
    const rebuilt: (string | Include)[] = [];
    let next = 0;
    const memberProblem = (message: string, field: 'name' | 'alias') =>
      proposedIncludes[next]!.alias === undefined
        ? cubeProblem(message, 'includes', next)
        : cubeProblem(message, 'includes', next, field);
    const members = originals[index]!;
    for (const [position, member] of members.entries()) {
      const candidate = proposedIncludes[next];
      const locked = protectedNames.has(member.name) || protectedNames.has(exposed(member));
      if (!candidate || candidate.name !== member.name) {
        if (locked) {
          // A missing member has no position. Only flag an entry that cannot match later.
          if (candidate && !members.some((item, i) => i > position && item.name === candidate.name)) {
            throw memberProblem(protectedMember, 'name');
          }
          throw new Error(protectedMember);
        }
        continue;
      }
      const name = exposed(candidate);
      if (candidate.alias !== member.alias && (locked || protectedNames.has(name))) {
        throw memberProblem(protectedMember, 'alias');
      }
      // Reserve even removed names so an existing reference cannot silently change meaning.
      if (after.has(name) || (name !== exposed(member) && before.has(name))) {
        throw memberProblem(duplicateMember, 'alias');
      }
      next++;
      after.add(name);
      // Pair the approved draft label with the original public name. The underlying
      // cube field can have a different name and must never be used for a preview.
      previewMembers.push({ draft: `${viewName}.${name}`, live: `${viewName}.${exposed(member)}` });
      rebuilt.push(candidate.alias === undefined ? member.name : { name: member.name, alias: candidate.alias });
    }
    if (next !== proposedIncludes.length) throw memberProblem(invalidIncludes, 'name');
    if (!rebuilt.length) throw cubeProblem('Keep at least one member in each join path.', 'includes');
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
