// The dashboard document (ADR 0050, docs/reference/dashboard-format.md) and the one judge of it. What a JSON Schema can say
// stands in platform/schemas/dashboard-v1.schema.json; the rest is checked here. The module reads that file when it loads
// and nothing else, no setting and no environment variable, so that a tool without a server can use it.
import { readFileSync } from 'node:fs';
import { Ajv2020, type SchemaObject, type ErrorObject } from 'ajv/dist/2020.js';
import { HttpError } from './errors.js';
import { SETTING_FLAGS, type Install } from './settings/index.js';
import { WIDGET_FLAGS } from './widgets/index.js';

export const FORMAT_VERSION = 1;

const COLUMNS = 12;
const MAX_ROWS = 10_000;
const MAX_WIDGETS = 500;
/** Of the UTF-8 text JSON.stringify gives for the document. */
const MAX_BYTES = 262_144;

/** Whole cells of the grid of the canvas, the group or the tab the widget lies in. */
export interface Position {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A widget in a container that places its widgets: the canvas, a grid or a tab. In a stack it has no position. */
export type Placed<W> = W & { position: Position };

export interface ChartWidget {
  id: string;
  type: 'chart';
  /** The report's uid. */
  report: string;
  title?: string;
  parameters?: Record<string, string>;
  crossFilter?: false;
}

export interface TextWidget {
  id: string;
  type: 'text';
  markdown: string;
}

export interface FilterWidget {
  id: string;
  type: 'filter';
  member: string;
  also?: string[];
  operator: string;
  values: string[];
  defaultFrom?: 'country';
  label?: string;
  exclude?: string[];
}

export interface TimeGrainWidget {
  id: string;
  type: 'time-grain';
  grains: string[];
  default: string | null;
  label?: string;
  exclude?: string[];
}

export interface FieldSwitcherWidget {
  id: string;
  type: 'field-switcher';
  members: string[];
  default: string | null;
  label?: string;
  exclude?: string[];
}

export type LeafWidget = ChartWidget | TextWidget | FilterWidget | TimeGrainWidget | FieldSwitcherWidget;

export interface StackWidget {
  id: string;
  type: 'stack';
  direction: 'row' | 'column';
  widgets: LeafWidget[];
}

export interface GridWidget {
  id: string;
  type: 'grid';
  title?: string;
  widgets: Placed<LeafWidget>[];
}

export interface DashboardTab {
  id: string;
  title: string;
  widgets: Placed<LeafWidget | StackWidget | GridWidget>[];
}

export interface TabsWidget {
  id: string;
  type: 'tabs';
  tabs: DashboardTab[];
}

export type Widget = LeafWidget | StackWidget | GridWidget | TabsWidget;
export type WidgetType = Widget['type'];

export interface DashboardSettings {
  dateRange: string | null;
  timeZone: string | null;
  crossFilter: boolean;
  /** Seconds; null or absent: none. */
  refresh?: number | null;
}

export interface DashboardDocument {
  formatVersion: typeof FORMAT_VERSION;
  title: string;
  description: string;
  settings: DashboardSettings;
  widgets: Placed<Widget>[];
}

const matchesSchema = new Ajv2020({ strict: true, allowUnionTypes: true }).compile<DashboardDocument>(
  JSON.parse(readFileSync(new URL('../schemas/dashboard-v1.schema.json', import.meta.url), 'utf8')) as SchemaObject,
);

/**
 * The refusal of a document: the path of the first thing that is wrong, and the rule. It never holds a value or an unknown
 * key of the document, because messages reach logs and screens.
 */
function invalid(path: string, rule: string): HttpError {
  return new HttpError(400, `document is not valid: ${path === '' ? '' : `${path} `}${rule}`);
}

/** The rule a schema error names, from the schema only. */
function ruleOf(error: ErrorObject): string {
  const params = error.params as { type?: string | string[]; allowedValue?: unknown; allowedValues?: unknown[] };
  switch (error.keyword) {
    case 'additionalProperties':
      return 'has a key that is not allowed';
    case 'false schema':
      return 'is not allowed here';
    case 'type':
      return `must be ${[params.type].flat().join(' or ')}`;
    case 'const':
      return `must be ${JSON.stringify(params.allowedValue)}`;
    case 'enum':
      return `must be one of ${(params.allowedValues ?? []).map((v) => JSON.stringify(v)).join(', ')}`;
    case 'uniqueItems':
      return 'must not have an entry twice';
    default:
      return error.message ?? 'is not valid';
  }
}

type MaybePlaced = Widget & { position?: Position };

interface WidgetList {
  /** The path of the list in the document. */
  path: string;
  widgets: readonly MaybePlaced[];
}

/** Every list of widgets: the canvas's, then those of the groups and tabs in it. */
function* widgetLists(widgets: readonly MaybePlaced[], path = '/widgets'): Generator<WidgetList> {
  yield { path, widgets };
  for (const [i, widget] of widgets.entries()) {
    if (widget.type === 'stack' || widget.type === 'grid') yield* widgetLists(widget.widgets, `${path}/${i}/widgets`);
    if (widget.type === 'tabs') {
      for (const [t, tab] of widget.tabs.entries()) yield* widgetLists(tab.widgets, `${path}/${i}/tabs/${t}/widgets`);
    }
  }
}

export function* allWidgets(document: DashboardDocument): Generator<{ path: string; widget: MaybePlaced }> {
  for (const list of widgetLists(document.widgets)) {
    for (const [i, widget] of list.widgets.entries()) yield { path: `${list.path}/${i}`, widget };
  }
}

/** Refuses what jsonb cannot hold: a NUL, and half of a surrogate pair. */
function checkTexts(value: unknown, path = ''): void {
  if (typeof value === 'string') {
    if (value.includes('\0')) throw invalid(path, 'must not contain a NUL character');
    if (/\p{Surrogate}/u.test(value)) throw invalid(path, 'must not contain a lone surrogate');
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) checkTexts(item, `${path}/${key}`);
  }
}

/** Whether the runtime knows the name of the zone. An offset such as +02:00 is no name, though Intl takes it. */
function isTimeZone(name: string): boolean {
  if (!/^[A-Za-z]/.test(name)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

function checkIds(document: DashboardDocument): void {
  const widgets = new Set<string>();
  const taken = new Set<string>();
  const take = (id: string, path: string): void => {
    if (taken.has(id)) throw invalid(`${path}/id`, 'must be unique in the document');
    taken.add(id);
  };
  for (const { path, widget } of allWidgets(document)) {
    take(widget.id, path);
    widgets.add(widget.id);
    if (widget.type === 'tabs') widget.tabs.forEach((tab, t) => take(tab.id, `${path}/tabs/${t}`));
  }
  for (const { path, widget } of allWidgets(document)) {
    if (!('exclude' in widget)) continue;
    const missing = widget.exclude?.findIndex((id) => !widgets.has(id)) ?? -1;
    if (missing >= 0) throw invalid(`${path}/exclude/${missing}`, 'must be the id of a widget in the document');
  }
}

const overlap = (a: Position, b: Position): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The height of a grid or tabs widget: a row for its title or tab bar, and its content, 2 rows when that is empty. */
function containerHeight(lists: readonly (readonly { position: Position }[])[]): number {
  const bottom = Math.max(0, ...lists.map((list) => Math.max(0, ...list.map(({ position: p }) => p.y + p.h))));
  return 1 + (bottom === 0 ? 2 : bottom);
}

function checkPlaces(document: DashboardDocument): void {
  for (const { path, widgets } of widgetLists(document.widgets)) {
    const before: Position[] = [];
    for (const [i, widget] of widgets.entries()) {
      const at = widget.position;
      if (at === undefined) continue; // in a stack
      const here = `${path}/${i}/position`;
      if (at.x + at.w > COLUMNS) throw invalid(here, `x + w must be <= ${COLUMNS}`);
      if (at.y + at.h > MAX_ROWS) throw invalid(here, `y + h must be <= ${MAX_ROWS}`);
      const covered = before.findIndex((other) => overlap(at, other));
      if (covered >= 0) throw invalid(here, `must not overlap ${path}/${covered}/position`);
      before.push(at);
    }
  }
  // Afterwards, so that a widget in a wrong place is named before the container that holds it.
  for (const { path, widget } of allWidgets(document)) {
    if (widget.type !== 'grid' && widget.type !== 'tabs') continue;
    const lists = widget.type === 'grid' ? [widget.widgets] : widget.tabs.map((tab) => tab.widgets);
    if (widget.position?.h !== containerHeight(lists)) {
      throw invalid(
        `${path}/position/h`,
        'must be one row more than the content, which counts as 2 rows when it is empty',
      );
    }
  }
}

const viewOf = (member: string): string => member.slice(0, member.indexOf('.'));

function checkControls(document: DashboardDocument): void {
  const controls = new Set(
    [...allWidgets(document)].filter(({ widget }) => widget.type === 'filter').map(({ widget }) => widget.id),
  );
  for (const { path, widget } of allWidgets(document)) {
    if (widget.type === 'chart' && widget.parameters) {
      for (const [name, id] of Object.entries(widget.parameters)) {
        if (!controls.has(id)) throw invalid(path + '/parameters/' + name, 'must name a filter control');
      }
    }
  }
  for (const { path, widget } of allWidgets(document)) {
    if (widget.type === 'filter') {
      const views = new Set([viewOf(widget.member)]);
      for (const [i, member] of (widget.also ?? []).entries()) {
        if (views.has(viewOf(member))) throw invalid(`${path}/also/${i}`, 'must be of a view not named before');
        views.add(viewOf(member));
      }
    }
    if (widget.type === 'field-switcher') {
      const first = viewOf(widget.members[0] ?? '');
      const other = widget.members.findIndex((member) => viewOf(member) !== first);
      if (other >= 0) throw invalid(`${path}/members/${other}`, 'must be of the same view as the first');
      if (widget.default !== null && !widget.members.includes(widget.default)) {
        throw invalid(`${path}/default`, 'must be null or one of the members');
      }
    }
    if (widget.type === 'time-grain' && widget.default !== null && !widget.grains.includes(widget.default)) {
      throw invalid(`${path}/default`, 'must be null or one of the grains');
    }
  }
}

/** Refuses a document of a later format version. A function from an older version to this one belongs here; none exists. */
function bringForward(value: unknown): unknown {
  const version = (value as { formatVersion?: unknown } | null | undefined)?.formatVersion;
  if (typeof version === 'number' && Number.isInteger(version) && version > FORMAT_VERSION) {
    throw invalid('/formatVersion', `is newer than this release can read (${FORMAT_VERSION})`);
  }
  return value;
}

/** The document, when it is valid; else an HttpError 400 with the first thing that is wrong. The value is not changed. */
export function parseDashboard(value: unknown): DashboardDocument {
  const document = bringForward(value);
  // First, because it bounds the depth of the value for the checks after it.
  if (!matchesSchema(document)) {
    const [error] = matchesSchema.errors ?? [];
    throw error ? invalid(error.instancePath, ruleOf(error)) : invalid('', 'does not match the schema');
  }
  if (Buffer.byteLength(JSON.stringify(document)) > MAX_BYTES) throw invalid('', `must be at most ${MAX_BYTES} bytes`);
  if ([...allWidgets(document)].length > MAX_WIDGETS) throw invalid('', `must have at most ${MAX_WIDGETS} widgets`);
  checkTexts(document);
  if (document.settings.timeZone !== null && !isTimeZone(document.settings.timeZone)) {
    throw invalid('/settings/timeZone', 'must be the name of a time zone');
  }
  checkIds(document);
  checkPlaces(document);
  checkControls(document);
  return document;
}

/**
 * For saving: parseDashboard, and no widget type, setting or time zone that this release or this install does not take
 * (the flag files in widgets/ and settings/).
 */
export function acceptDashboard(value: unknown, install: Install = { timeZones: [] }): DashboardDocument {
  const document = parseDashboard(value);
  const on = new Set(WIDGET_FLAGS.filter((flag) => flag.on).flatMap((flag) => flag.types));
  for (const { path, widget } of allWidgets(document)) {
    if (!on.has(widget.type)) throw invalid(`${path}/type`, 'is a widget type this release cannot save yet');
  }
  for (const flag of SETTING_FLAGS) {
    const setting = document.settings[flag.key];
    if (setting !== undefined && !flag.accepts(setting, install)) {
      throw invalid(`/settings/${flag.key}`, 'has a value this install cannot save');
    }
  }
  return document;
}

/** The uids of all reports the document names, groups and tabs included, each once. */
export function reportUids(document: DashboardDocument): string[] {
  const uids = new Set<string>();
  for (const { widget } of allWidgets(document)) if (widget.type === 'chart') uids.add(widget.report);
  return [...uids];
}
