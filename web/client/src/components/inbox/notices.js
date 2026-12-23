const types = {
  report: { label: 'Report', path: 'reports' },
  dashboard: { label: 'Dashboard', path: 'dashboards' },
  folder: { label: 'Folder', path: 'home' },
};

export function notice(item) {
  if (item.kind !== 'shared') return { title: 'Notification' };
  const object = item.object;
  if (!object || !Number.isInteger(object.id) || object.id < 1 || !Object.hasOwn(types, object.kind)) return { title: 'This shared item is no longer available.' };
  const type = types[object.kind];
  return {
    title: object.name,
    caption: item.count > 1 ? `${type.label} shared with you ${item.count} times` : `${type.label} shared with you`,
    href: `#/${type.path}/${object.id}`,
  };
}
