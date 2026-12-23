// The rules of the chart registry (plan 2.6 package 1, ADR 0053). Pure: registry.js hands in the files Vite finds, and
// tests/web/charts-registry.test.mjs those it reads itself. How to add a type: docs/reference/charts/index.md.

/** The common controls a type can say it works with (the panel of package 8). */
export const COMMON_CONTROLS = ['series', 'category', 'value', 'stack', 'referenceLines', 'labels'];

/** What an unknown type is shown as. */
const FALLBACK = 'table';

const fileName = (path) => path.split('/').pop();
const baseName = (path) => fileName(path).replace(/\.jsx?$/, '');

function checkType(path, type, viewsByName) {
  const refuse = (why) => { throw new Error(`chart type ${fileName(path)}: ${why}`); };
  if (!type || typeof type !== 'object') refuse('it exports no type by default');
  if (type.id !== baseName(path)) refuse(`its id "${type.id}" is not the name of the file`);
  if (typeof type.label !== 'string' || !type.label) refuse('it has no label');
  if (!Number.isFinite(type.order)) refuse('its order is not a number');
  if (typeof type.problem !== 'function') refuse('it has no function problem');
  const builds = type.build !== undefined;
  if (builds === (type.view !== undefined)) refuse(`it needs either build or view, and has ${builds ? 'both' : 'neither'}`);
  if (builds && typeof type.build !== 'function') refuse('build must be a function');
  if (!builds && (typeof type.view !== 'string' || !type.view.trim())) refuse('view must name a component');
  if (!builds && !viewsByName.get(type.view)) refuse(`no component for view "${type.view}"`);
  if (!Array.isArray(type.uses)) refuse('uses is not a list');
  const unknown = type.uses.filter((word) => !COMMON_CONTROLS.includes(word));
  if (unknown.length) refuse(`uses names "${unknown.join('", "')}", which is no common control`);
}

/**
 * The registry of the types: `types`, `settings` and `views` are objects of a file's path and its default export. Refuses, with
 * the file's name, what breaks the contract. Answers
 *   types           the types by their order: the picker's list
 *   has(id)         whether there is such a type
 *   typeOf(id)      the type; for everything unknown the table
 *   settingsOf(id)  the component with the type's own controls, or null
 *   viewOf(name)    the component a type with `view` names
 */
export function buildRegistry(types, settings = {}, views = {}) {
  const viewsByName = new Map(Object.entries(views).map(([path, component]) => [baseName(path), component]));
  const byId = new Map();
  const byOrder = new Map();
  for (const [path, type] of Object.entries(types)) {
    checkType(path, type, viewsByName);
    if (byId.has(type.id)) throw new Error(`chart type ${fileName(path)}: the id "${type.id}" is already taken`);
    if (byOrder.has(type.order)) throw new Error(`chart type ${fileName(path)}: the order ${type.order} is already that of "${byOrder.get(type.order)}"`);
    byId.set(type.id, type);
    byOrder.set(type.order, type.id);
  }
  const settingsById = new Map();
  for (const [path, component] of Object.entries(settings)) {
    const id = baseName(path);
    if (!byId.has(id)) throw new Error(`chart settings ${fileName(path)}: there is no chart type "${id}"`);
    settingsById.set(id, component);
  }
  if (!byId.has(FALLBACK)) throw new Error(`chart registry: missing fallback type ${FALLBACK}.js`);
  return {
    types: [...byId.values()].sort((a, b) => a.order - b.order),
    has: (id) => byId.has(id),
    typeOf: (id) => byId.get(id) ?? byId.get(FALLBACK),
    settingsOf: (id) => settingsById.get(id) ?? null,
    viewOf: (name) => viewsByName.get(name),
  };
}

/**
 * What a chart shows, decided here and nowhere else: { text } a sentence in place of the drawing, { view, props } a view of
 * React, or { option, notes, name } a drawing of ECharts. `type` is the type itself (typeOf). The query is judged first
 * (`problem`), then the data (`build`'s own problem).
 */
export function whatToDraw({ type, resultSet, query, shape, options, pal, height }) {
  const missing = type.problem(shape, options);
  if (missing) return { text: missing };
  if (type.view) return { view: type.view, props: { resultSet, query, shape, options, pal, height } };
  const { problem, option, points, notes = [], name = type.label } = type.build({ resultSet, query, shape, options, pal }) ?? {};
  if (problem) return { text: problem };
  if (!option) throw new Error(`chart type "${type.id}": build answered neither an option nor a problem`);
  const drawing = { option, notes, name };
  if (points) {
    const others = Object.fromEntries(shape.dims.map((id) => [id, shape.ann.dimensions?.[id]?.other]));
    drawing.points = { ...points, query, pivot: shape.pivotConfig, others };
  }
  return drawing;
}
