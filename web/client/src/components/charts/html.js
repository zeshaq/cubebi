// Text for the tooltips. ECharts takes a tooltip as an HTML string, so everything in it that comes from data, or that a
// person typed, goes through esc(): the same five characters as ECharts' own encodeHTML, without importing ECharts.

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);
