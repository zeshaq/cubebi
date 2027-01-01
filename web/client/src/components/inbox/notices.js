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

function dashboardReady({ id, object, detail, expired, summaryAvailable, sharedSchedule }) {
  const unavailable = { title: 'This dashboard is no longer available.' };
  const validId = Number.isSafeInteger(id) && id > 0;
  const available = !expired && object?.kind === 'dashboard' && Number.isSafeInteger(object.id) && object.id > 0 &&
    typeof object.name === 'string' && object.name.trim() && !object.expired && !detail?.expired;
  if (sharedSchedule === true) {
    if (!validId) return unavailable;
    return {
      leaveId: id,
      caption: 'Someone else scheduled this dashboard. Your current access applies.',
      ...(available ? {
        title: `Dashboard ready · ${object.name}`,
        href: `#/dashboards/${object.id}`,
      } : unavailable),
    };
  }
  if (sharedSchedule !== undefined && sharedSchedule !== false) return unavailable;
  const view = detail?.view;
  if (!available || typeof view !== 'string' || view.length > 8000 || !/^[A-Za-z0-9._~!*'()%=&-]*$/.test(view)) return unavailable;
  return {
    title: `Dashboard ready · ${object.name}`,
    ...(summaryAvailable === true && validId && { answerId: id }),
    href: `#/dashboards/${object.id}${view ? '?' + view : ''}`,
  };
}

function reportAnswer({ id, object, expired, detail }) {
  if (expired || detail != null || !Number.isSafeInteger(id) || id < 1 ||
      object?.kind !== 'report' || object.expired || !Number.isSafeInteger(object.id) || object.id < 1 ||
      typeof object.name !== 'string' || !object.name.trim()) {
    return { title: 'This answer is no longer available.' };
  }
  return {
    title: `Report answer · ${object.name}`,
    href: `#/reports/${object.id}`,
    answerId: id,
  };
}

export function notice(item) {
  if (!item || typeof item !== 'object') return { title: 'Notification' };
  if (item.kind === 'report_answer') return reportAnswer(item);
  if (item.kind === 'chat_answer') {
    if (!Number.isSafeInteger(item.id) || item.id < 1 || item.available !== true || item.expired ||
        item.object != null || item.detail != null) return { title: 'This answer is no longer available.' };
    return { title: 'Scheduled question answered', answerId: item.id };
  }
  if (item.kind === 'job_failed') return jobFailed(item);
  if (item.kind === 'alert_fired') return alertFired(item);
  if (item.kind === 'dashboard_ready') return dashboardReady(item);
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
