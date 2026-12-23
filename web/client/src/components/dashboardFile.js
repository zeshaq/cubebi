// Exporting and importing a dashboard as a format version 1 document (platform/src/dashboardFormat.ts). Pure functions with
// no imports: the stored layout holds chart widgets by tile id (`tile-<item.id>`) and no report, so the document's `report`
// field (the report's uid) is filled in from the items on export and taken back off, in order, on import.

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

function checkTimeZone(value) {
  if (typeof value !== 'string' || value === '' || !/^[A-Za-z]/.test(value)) {
    throw new Error('Invalid timeZone: must be the name of a time zone');
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
  } catch {
    throw new Error('Invalid timeZone: must be the name of a time zone');
  }
}

function mapNested(widget, mapWidget) {
  const next = { ...widget };
  if (widget.widgets !== undefined) {
    if (!Array.isArray(widget.widgets)) throw new Error('Invalid widget: widgets must be an array');
    next.widgets = widget.widgets.map(mapWidget);
  }
  if (widget.tabs !== undefined) {
    if (!Array.isArray(widget.tabs)) throw new Error('Invalid widget: tabs must be an array');
    next.tabs = widget.tabs.map((tab) => {
      if (!isRecord(tab)) throw new Error('Invalid tab in widget');
      if (tab.widgets === undefined) return { ...tab };
      if (!Array.isArray(tab.widgets)) throw new Error('Invalid tab: widgets must be an array');
      return { ...tab, widgets: tab.widgets.map(mapWidget) };
    });
  }
  return next;
}

// Top-level widgets must be positioned. Nested stack children have no position.
// The server validates the entire document before committing a replacement.
function checkPlacement(widgets) {
  for (const widget of widgets) {
    if (!widget?.id || !['x', 'y', 'w', 'h'].every(key => Number.isInteger(widget.position?.[key]))) {
      throw new Error('Missing widget ID or grid position');
    }
  }
}

function reportUidOf(item) {
  if (!isRecord(item) || item.id === undefined || item.id === null || item.id === '') {
    throw new Error('A dashboard item has no id');
  }
  if (!isRecord(item.report) || typeof item.report.uid !== 'string' || item.report.uid === '') {
    throw new Error(`Dashboard item ${item.id} has no visible report`);
  }
  return item.report.uid;
}

/** The format version 1 document for this layout: chart widgets gain `report`, everything else is carried over. */
export function dashboardFile(title, description, layout, items) {
  if (typeof title !== 'string' || !title) throw new Error('Dashboard title must be a string');
  if (typeof description !== 'string') throw new Error('Dashboard description must be a string');
  if (!isRecord(layout) || typeof layout.crossFilter !== 'boolean' || !Array.isArray(layout.widgets)) throw new Error('A layout with widgets is required');
  if (!Array.isArray(items)) throw new Error('Dashboard items are required');

  let timeZone = null;
  if (layout.timeZone !== undefined && layout.timeZone !== null) {
    checkTimeZone(layout.timeZone);
    timeZone = layout.timeZone;
  }

  checkPlacement(layout.widgets);
  const uidByItemId = new Map();
  for (const item of items) {
    const key = String(item?.id);
    if (uidByItemId.has(key)) throw new Error(`Duplicate dashboard item: ${key}`);
    uidByItemId.set(key, reportUidOf(item));
  }

  const mapWidget = (widget) => {
    if (!isRecord(widget)) throw new Error('Invalid widget in layout');
    if (widget.type !== 'chart' && /^tile-[0-9]+$/.test(widget.id)) throw new Error('Reserved chart ID');
    if (widget.type === 'chart') {
      if (typeof widget.id !== 'string' || !widget.id.startsWith('tile-') || widget.id.length === 'tile-'.length) {
        throw new Error(`Chart widget ${widget.id ?? ''} does not match a dashboard item`);
      }
      const uid = uidByItemId.get(widget.id.slice('tile-'.length));
      if (uid === undefined) throw new Error(`Chart widget ${widget.id} has no matching report`);
      return { ...widget, report: uid };
    }
    return mapNested(widget, mapWidget);
  };

  return {
    formatVersion: 1,
    title,
    description: description ?? '',
    settings: { dateRange: null, timeZone, crossFilter: Boolean(layout.crossFilter),
      ...(layout.refresh === undefined ? {} : { refresh: layout.refresh }) },
    widgets: layout.widgets.map(mapWidget),
  };
}

/** The layout stored in a format version 1 document: chart widgets lose `report` and take the id of the item for their uid. */
export function readDashboardFile(text, items) {
  if (typeof text !== 'string' || text.trim() === '') throw new Error('Dashboard file is empty');
  let document;
  try {
    document = JSON.parse(text);
  } catch (error) {
    throw new Error(`Dashboard file is not valid JSON: ${error.message}`);
  }
  if (!isRecord(document)) throw new Error('Dashboard file is not a dashboard document');
  if (document.formatVersion !== 1) throw new Error('Dashboard file has an unsupported formatVersion');
  if (typeof document.title !== 'string' || document.title === '') throw new Error('Dashboard file is missing a title');
  if (typeof document.description !== 'string') throw new Error('Dashboard file is missing a description');
  if (!isRecord(document.settings) || typeof document.settings.crossFilter !== 'boolean') {
    throw new Error('Dashboard file settings are invalid');
  }
  const hasTimeZone = Object.prototype.hasOwnProperty.call(document.settings, 'timeZone');
  if (hasTimeZone && document.settings.timeZone !== null) checkTimeZone(document.settings.timeZone);
  if (!Array.isArray(document.widgets)) throw new Error('Dashboard file widgets must be an array');
  if (!Array.isArray(items)) throw new Error('Dashboard items are required');

  checkPlacement(document.widgets);
  // One queue of item ids per report uid, in item order: a report used twice takes the first unused item of its uid.
  const queues = new Map();
  const remap = new Map();
  const excluded = [];
  for (const item of items) {
    reportUidOf(item);
    const queue = queues.get(item.report.uid);
    if (queue) queue.push(item.id);
    else queues.set(item.report.uid, [item.id]);
  }

  const mapWidget = (widget) => {
    if (!isRecord(widget)) throw new Error('Dashboard file has an invalid widget');
    if (widget.type === 'chart') {
      if (typeof widget.report !== 'string' || widget.report === '') {
        throw new Error('Dashboard file has a chart without a report');
      }
      const queue = queues.get(widget.report);
      if (!queue || queue.length === 0) {
        throw new Error(`Dashboard file names a report that is not available: ${widget.report}`);
      }
      const { report: _report, ...rest } = widget;
      if (!widget.id || remap.has(widget.id)) throw new Error('Missing or duplicate chart ID');
      const id = 'tile-' + queue.shift();
      remap.set(widget.id, id);
      return { ...rest, id };
    }
    const mapped = mapNested(widget, mapWidget);
    if (Array.isArray(mapped.exclude)) excluded.push(mapped);
    return mapped;
  };

  const widgets = document.widgets.map(mapWidget);
  for (const control of excluded) {
    control.exclude = control.exclude.map(id => {
      if (!remap.has(id)) throw new Error('Unknown chart in filter exclusions');
      return remap.get(id);
    });
  }
  for (const [uid, queue] of queues) {
    if (queue.length > 0) throw new Error(`Dashboard file does not use every available report: ${uid}`);
  }
  const { refresh, crossFilter } = document.settings;
  return { widgets, crossFilter, ...(hasTimeZone ? { timeZone: document.settings.timeZone } : {}), ...(refresh === undefined ? {} : { refresh }) };
}
