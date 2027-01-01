// Keep operations as intent until their turn in the save queue, including on retry.
import { addItem, bottomOf, moveItem, readingOrder, removeItem, resizeItem, settle } from '../gridLayout.js';

export const autoHeight = (widget) => ['grid', 'tabs'].includes(widget.type);
export const limitsFor = (widget) => {
  if (widget.type === 'chart') return { minW: 3, minH: 3 };
  if (autoHeight(widget)) return { minW: 2, minH: widget.position.h, maxH: widget.position.h };
  return { minW: 2, minH: 1 };
};

export const cells = (widgets) => widgets.map((widget) => ({ id: widget.id, ...widget.position, widget }));
function positioned(items) {
  return readingOrder(items).map(({ widget, x, y, w, h }) => ({ ...widget, position: { x, y, w, h } }));
}

// Printing and the schedule preview must select the same tab, including the default.
export function selectedTab(widget, tabId) {
  return widget.tabs?.find((entry) => entry.id === tabId) || widget.tabs?.[0];
}

export function* walk(widgets, parent = null) {
  for (const widget of widgets) {
    yield { widget, parent };
    if (widget.widgets) yield* walk(widget.widgets, widget);
    for (const tab of widget.tabs || []) yield* walk(tab.widgets, tab);
  }
}

// Find a list by its owner's id. When a nested list changes, recompute the heights
// of its ancestors and settle siblings on each level where the height changed.
function editList(widgets, owner, transform) {
  if (!owner) return transform(widgets);
  const amend = (group) => {
    const next = group.id === owner ? transform(group.widgets) : editList(group.widgets, owner, transform);
    return next === group.widgets ? group : { ...group, widgets: next };
  };
  for (const widget of widgets) {
    let next = widget;
    if (widget.widgets) next = amend(widget);
    if (widget.tabs) {
      const tabs = widget.tabs.map(amend);
      if (tabs.some((tab, i) => tab !== widget.tabs[i])) next = { ...widget, tabs };
    }
    if (next === widget) continue;
    const result = widgets.map((entry) => entry === widget ? next : entry);
    if (autoHeight(next)) {
      const h = 1 + (Math.max(...(next.tabs || [next]).map((group) => bottomOf(cells(group.widgets)))) || 2);
      if (h !== next.position.h) {
        next.position = { ...next.position, h };
        return positioned(settle(cells(result), next.id));
      }
    }
    return result;
  }
  return widgets;
}

function insert(widgets, widget, parent) {
  return editList(widgets, parent?.id, (list) => {
    const { position, ...content } = widget;
    if (parent?.type === 'stack') return [...list, content];
    const { w = 6, h = widget.type === 'chart' ? 8 : 3 } = position || {};
    return positioned(addItem(cells(list), { widget, id: widget.id, w, h }));
  });
}

export function destinations(widgets, widget) {
  const targets = [{ id: '', name: 'Dashboard' }];
  if (widget.type === 'tabs') return targets;
  for (const { widget: group } of walk(widgets)) {
    if (group.tabs) {
      for (const tab of group.tabs) targets.push({ ...tab, name: 'Tab · ' + tab.title });
    } else if (group.widgets && !widget.widgets) {
      targets.push({ ...group, name: group.title || (group.type === 'stack' ? 'Stack' : 'Grid') + ' · ' + targets.length });
    }
  }
  return targets;
}

export function layoutAfter(layout, change) {
  const { op, widgetId, patch } = change;
  if (op === 'replace') return change.layout;
  if (op === 'timeZone') return { ...layout, timeZone: change.value };
  if (op === 'refresh') return { ...layout, refresh: change.value };
  if (op === 'crossFilter') return { ...layout, crossFilter: change.value };
  const all = [...walk(layout.widgets)];
  const found = all.find(({ widget }) => widget.id === (widgetId ?? change.widget?.id));
  if (op === 'insert') {
    if (found) return layout;
    return { ...layout, widgets: insert(layout.widgets, change.widget) };
  }
  if (!found) return layout;
  const { widget, parent } = found;
  const edit = (fn) => editList(layout.widgets, parent?.id, fn);
  const remove = () => edit((list) => widget.position
    ? positioned(removeItem(cells(list), widgetId))
    : list.filter((entry) => entry !== widget));
  if (op === 'transfer') {
    const target = destinations(layout.widgets, widget).find((entry) => entry.id === change.to);
    if (!target || (parent?.id || '') === target.id) return layout;
    return { ...layout, widgets: insert(remove(), widget, target) };
  }
  if (op === 'delete') {
    // Chart removal goes through the existing item API. Never drop children implicitly.
    if (widget.type === 'chart' || widget.widgets?.length || widget.tabs?.some((tab) => tab.widgets.length)) return layout;
    let widgets = remove();
    for (const entry of walk(widgets)) {
      if (Object.values(entry.widget.parameters || {}).includes(widgetId)) {
        const parameters = Object.fromEntries(Object.entries(entry.widget.parameters).filter(([, id]) => id !== widgetId));
        widgets = editList(widgets, entry.parent?.id, list => list.map(item => item.id === entry.widget.id
          ? { ...item, parameters } : item));
      }
      if (entry.widget.exclude?.includes(widgetId)) {
        widgets = editList(widgets, entry.parent?.id, (list) => list.map((item) => item.id === entry.widget.id
          ? { ...item, exclude: item.exclude.filter((id) => id !== widgetId) } : item));
      }
    }
    return { ...layout, widgets };
  }
  const widgets = edit((list) => {
    if (op === 'update') return list.map((item) => item === widget ? { ...widget, ...patch } : item);
    if (op === 'renameTab') return list.map((item) => item !== widget ? item : {
      ...item, tabs: item.tabs.map((tab) => tab.id === change.tabId ? { ...tab, title: change.title } : tab),
    });
    if (!['move', 'size'].includes(op)) throw new TypeError('Unknown layout operation');
    if (!widget.position) return list;
    const start = cells(list);
    const asked = { ...widget.position, ...change.asked };
    const next = op === 'move' ? moveItem(start, widgetId, asked) : resizeItem(start, widgetId, asked, limitsFor(widget));
    return start === next ? list : positioned(next);
  });
  return { ...layout, widgets };
}
