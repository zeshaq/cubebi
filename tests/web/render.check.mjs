// Renders components of the client without a browser and compares what stands in them (plan 2.6, S5). For components that no
// page shows yet, and for properties no page passes.
//
//   node tests/web/render.check.mjs [<name> ...]     tests/web/render/<name>.jsx; without a name every file of that folder
//
// It needs web/node_modules (npm ci in web/), so it runs in a package's throwaway container and not in CI; its name keeps it
// out of `node --test tests/web/*.test.mjs`. It builds each case file with the Vite of web/ for the server and renders each
// case with react-dom/server: no effect runs, nobody types or clicks. What it writes goes to a new folder under the system's
// temporary folder and is removed again.
//
// A case file exports a list: { name, element, theme?, expect }. `theme` is 'light' (the default) or 'dark'. `expect` names
//   texts     texts that must stand in the case, each somewhere in its visible text
//   noTexts   texts that must not
//   labels    accessible names that must be there: aria-label, a control's <label>, or the text of a button
//   roles     { role: number }: exactly so many elements of that role, given or implied by the tag
//   checked   the names of all controls that are checked, pressed or selected, in their order
//   disabled  the names of all disabled controls, in their order
// Only what is named is compared. An unknown word, a case without an expectation and a file without a case fail.
// Exit status: 0 every case holds, 1 one does not, 2 it could not run.
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const web = fileURLToPath(new URL('../../web/', import.meta.url));
const folder = fileURLToPath(new URL('render/', import.meta.url));

const VOID = new Set(['area', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'", '#39': "'", nbsp: '\u00a0' };
const decode = (s) => s.replace(/&(#x27|#39|amp|lt|gt|quot|nbsp);/g, (_, name) => ENTITIES[name]);

/** The elements of React's markup in their order: { tag, attributes, text, parents }. React writes it well-formed. */
export function elementsOf(html) {
  const all = [];
  const open = [];
  for (const [, close, tag, rest, text] of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/g)) {
    if (text !== undefined) for (const e of open) e.text += decode(text);
    else if (close) {
      const e = open.pop();
      if (e?.tag !== tag) throw new Error(`the markup closes <${tag}> where <${e?.tag}> is open`);
    } else {
      const attributes = Object.fromEntries([...rest.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)].map(([, name, value = '']) => [name, decode(value)]));
      const element = { tag, attributes, text: '', parents: [...open] };
      all.push(element);
      if (!VOID.has(tag)) open.push(element);
    }
  }
  if (open.length) throw new Error(`the markup leaves <${open[open.length - 1].tag}> open`);
  return all;
}

const CONTROLS = new Set(['button', 'input', 'select', 'textarea']);
const IMPLIED = { button: 'button', select: 'combobox', textarea: 'textbox', table: 'table', img: 'img', dialog: 'dialog', fieldset: 'group', ul: 'list', ol: 'list' };
const INPUTS = { checkbox: 'checkbox', radio: 'radio', number: 'spinbutton', range: 'slider', button: 'button', submit: 'button' };
function roleOf({ tag, attributes }) {
  if (attributes.role) return attributes.role;
  if (tag === 'a') return 'href' in attributes ? 'link' : null;
  if (tag === 'input') return attributes.type === 'hidden' ? null : INPUTS[attributes.type] ?? 'textbox';
  return IMPLIED[tag] ?? null;
}
const tidy = (s) => s.replace(/\s+/g, ' ').trim();
function nameOf(element, all) {
  const { tag, attributes, parents, text } = element;
  if (attributes['aria-labelledby']) return tidy(attributes['aria-labelledby'].split(/\s+/).map((id) => all.find((e) => e.attributes.id === id)?.text ?? '').join(' '));
  if (attributes['aria-label']) return attributes['aria-label'];
  const label = all.find((e) => e.tag === 'label' && attributes.id && e.attributes.for === attributes.id) ?? parents.findLast((e) => e.tag === 'label');
  if (label && CONTROLS.has(tag)) return tidy(label.text);
  return ['button', 'link', 'radio', 'tab', 'checkbox', 'switch', 'option'].includes(roleOf(element)) ? tidy(text) : '';
}
const isTrue = (attributes, ...names) => names.some((n) => n in attributes && attributes[n] !== 'false');

/** What a case must say and does not, as sentences. */
export function compare(html, expect) {
  const all = elementsOf(html);
  const text = tidy(decode(html.replace(/<[^>]*>/g, ' ')));
  const named = (test) => all.filter((e) => test(e.attributes)).map((e) => nameOf(e, all));
  const same = (what, got, wanted) => (JSON.stringify(got) === JSON.stringify(wanted) ? [] : [`${what}: wanted ${JSON.stringify(wanted)}, got ${JSON.stringify(got)}`]);
  const names = all.map((e) => nameOf(e, all)).filter(Boolean);
  const rules = {
    texts: (list) => list.filter((t) => !text.includes(t)).map((t) => `the text "${t}" is missing in "${text.slice(0, 300)}"`),
    noTexts: (list) => list.filter((t) => text.includes(t)).map((t) => `the text "${t}" is there`),
    labels: (list) => list.filter((l) => !names.includes(l)).map((l) => `the label "${l}" is missing among ${JSON.stringify(names)}`),
    roles: (roles) => Object.entries(roles).flatMap(([role, n]) => same(`elements with the role ${role}`, all.filter((e) => roleOf(e) === role).length, n)),
    checked: (list) => same('the checked controls', named((a) => isTrue(a, 'checked', 'aria-checked', 'aria-pressed', 'aria-selected')), list),
    disabled: (list) => same('the disabled controls', named((a) => isTrue(a, 'disabled', 'aria-disabled')), list),
  };
  const words = Object.keys(expect ?? {});
  if (!words.length) return ['the case expects nothing'];
  return words.flatMap((word) => (rules[word] ? rules[word](expect[word]) : [`"${word}" is no expectation this check knows`]));
}

async function run(wanted) {
  const held = readdirSync(folder).filter((f) => f.endsWith('.jsx')).map((f) => f.slice(0, -4)).sort();
  const files = wanted.length ? wanted : held;
  const unknown = files.filter((f) => !held.includes(f));
  if (!files.length || unknown.length) throw new Error(unknown.length ? `there is no case file ${unknown.join(', ')} in ${folder}` : 'there is no case file');
  if (!existsSync(join(web, 'node_modules'))) throw new Error(`${web}node_modules is missing: run npm ci in web/ (in a throwaway container)`);
  const load = createRequire(join(web, 'package.json'));
  const fromWeb = (name) => import(pathToFileURL(load.resolve(name)).href);
  const { build } = await fromWeb('vite');
  const { default: react } = await fromWeb('@vitejs/plugin-react');

  const out = mkdtempSync(join(tmpdir(), 'cubebi-render-'));
  let failed = 0;
  let passed = 0;
  try {
    // One entry per case file, and react-dom/server from the same build, so that there is one React.
    const server = '\0render-server';
    await build({
      configFile: false,
      root: join(web, 'client'),
      logLevel: 'warn',
      cacheDir: join(out, 'cache'),
      plugins: [react(), {
        name: 'render-server',
        resolveId: (id) => (id === 'render-server' ? server : null),
        load: (id) => (id === server ? "export { renderToStaticMarkup } from 'react-dom/server';" : null),
      }],
      // The case files lie outside web/, where no node_modules is found on the way up.
      resolve: { dedupe: ['react', 'react-dom', '@cubejs-client/core'] },
      ssr: { noExternal: true },
      build: {
        ssr: true,
        outDir: join(out, 'dist'),
        emptyOutDir: true,
        rollupOptions: {
          input: { 'render-server': 'render-server', ...Object.fromEntries(files.map((f) => [f, join(folder, `${f}.jsx`)])) },
          output: { entryFileNames: '[name].mjs' },
        },
      },
    });
    const { renderToStaticMarkup } = await import(pathToFileURL(join(out, 'dist/render-server.mjs')).href);
    for (const file of files) {
      const { default: cases } = await import(pathToFileURL(join(out, 'dist', `${file}.mjs`)).href);
      if (!Array.isArray(cases) || !cases.length) throw new Error(`${file}.jsx exports no list of cases`);
      for (const { name, element, theme = 'light', expect } of cases) {
        // useMode() (theme.js) reads these two while it renders. They come after the imports: libraries look for a document too.
        globalThis.document = { documentElement: { dataset: { theme } } };
        globalThis.window = { matchMedia: () => ({ matches: theme === 'dark' }) };
        let why;
        try {
          why = compare(renderToStaticMarkup(element), expect);
        } catch (e) {
          why = [`it cannot be rendered: ${e.message}`];
        } finally {
          delete globalThis.document;
          delete globalThis.window;
        }
        if (why.length) failed += 1;
        else passed += 1;
        console.log(`  ${why.length ? 'FAIL' : 'PASS'}  ${file}: ${name}${why.length ? `: ${why.join(' | ')}` : ''}`);
      }
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  console.log(`render check: ${passed} passed, ${failed} failed`);
  return failed ? 1 : 0;
}

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (e) {
  console.error(`render check: could not run: ${e.message}`);
  process.exitCode = 2;
}
