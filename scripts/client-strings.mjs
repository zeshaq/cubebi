// Read source only. Include all text literals, even where a helper pushes a
// message indirectly. Translators can filter on kind and source location.
import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ts = createRequire(new URL('../platform/package.json', import.meta.url))('typescript');
const root = fileURLToPath(new URL('../web/client/src/', import.meta.url));

export function messages(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JSX);
  if (tree.parseDiagnostics.length) throw new Error('Cannot parse ' + file);
  const entries = [];
  function emit(node, kind, text) {
    if (!text.trim()) return;
    const { line, character } = tree.getLineAndCharacterOfPosition(node.getStart(tree));
    entries.push({ file, line: line + 1, column: character + 1, kind, text });
  }
  function visit(node) {
    if (ts.isJsxText(node)) emit(node, 'markup', node.text.trim());
    if (ts.isStringLiteralLike(node) && !ts.isImportDeclaration(node.parent) && !ts.isExportDeclaration(node.parent)) {
      const kind = ts.isJsxAttribute(node.parent) ? node.parent.name.getText(tree) : 'literal';
      emit(node, kind, node.text);
    }
    if (ts.isTemplateExpression(node)) {
      const text = node.templateSpans.map(({ literal }, index) => '{' + index + '}' + literal.text).join('');
      emit(node, 'template', node.head.text + text);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return entries;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = readdirSync(root, { recursive: true }).filter(path => /\.jsx?$/.test(path)).sort();
  for (const file of files) {
    const path = resolve(root, file);
    const source = readFileSync(path, 'utf8');
    for (const entry of messages(relative(root, path), source)) console.log(JSON.stringify(entry));
  }
}
