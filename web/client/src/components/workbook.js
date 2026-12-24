// The tree and report list are separate reads. Don't open a tab that has
// disappeared or moved out of this workbook between snapshots.
export function workbookRows(folder, reports) {
  const byId = new Map(reports.filter(r => r.folder_id === folder.id).map(r => [r.id, r]));
  return folder.tabs.map(id => byId.get(id)).filter(Boolean);
}

export function moveTab(ids, index, step) {
  const target = index + step;
  if (![-1, 1].includes(step) || !ids[index] || !ids[target]) return ids;
  const next = [...ids];
  [next[target], next[index]] = [next[index], next[target]];
  return next;
}
