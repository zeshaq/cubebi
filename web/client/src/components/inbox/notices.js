import { jobKind, jobReason } from '../jobReasons.js';
import { describeMatch } from '../alertResult.js';

const types = {
  report: { label: 'Report', path: 'reports' },
  dashboard: { label: 'Dashboard', path: 'dashboards' },
  folder: { label: 'Folder', path: 'home' },
};

const jobKinds = new Set(['report.run', 'alert', 'delivery']);

function jobFailed(item) {
  const detail = item.detail;
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return { title: 'Notification' };
  if (!Number.isInteger(detail.runId) || detail.runId < 1) return { title: 'Notification' };
  if (!jobKinds.has(detail.kind)) return { title: 'Notification' };
  if (typeof detail.reason !== 'string' || !detail.reason.trim()) return { title: 'Notification' };
  return {
    title: `${jobKind(detail.kind)} failed`,
    caption: `${jobReason(detail.reason)} · Run ${detail.runId}`,
  };
}

function alertFired({ object, detail, expired }) {
  const unavailable = { title: 'This alert is no longer available.' };
  if (expired || object?.kind !== 'report' || !Number.isSafeInteger(object.id) || object.id < 1 ||
      typeof object.name !== 'string' || !object.name.trim() || object.expired ||
      typeof detail?.measure !== 'string' || !detail.measure.trim() || detail.expired) return unavailable;
  const match = describeMatch(detail.rule, detail.numbers);
  if (!match) return unavailable;
  return {
    title: `Alert · ${object.name}`,
    caption: `${detail.measure} · ${match}`,
    href: `#/reports/${object.id}`,
  };
}

export function notice(item) {
  if (!item || typeof item !== 'object') return { title: 'Notification' };
  if (item.kind === 'job_failed') return jobFailed(item);
  if (item.kind === 'alert_fired') return alertFired(item);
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
