// The actions of the audit log, for the search form of pages/AuditLog.jsx (plan 1.7 package 2). The same list, in the same
// order, as AUDIT_ACTIONS in platform/src/audit.ts: tests/web/audit-actions.test.mjs fails when the two differ, so an
// action cannot be added on one side only. The chart.* actions are history (reports were charts until migration 0007): kept
// so that their records can be found, never written again. No import, so that test can load this file by itself.
export const AUDIT_ACTIONS = [
  'sign-in',
  'sign-in-failed',
  'sign-out',
  'sign-out-everywhere',
  'session-ended',
  'chart.create',
  'chart.update',
  'chart.delete',
  'report.create',
  'report.update',
  'report.delete',
  'folder.create',
  'folder.update',
  'folder.delete',
  'dashboard.create',
  'dashboard.update',
  'dashboard.delete',
  'dashboard.item.add',
  'dashboard.item.update',
  'dashboard.item.remove',
  'dashboard.order',
  'refused',
  'view-as.start',
  'view-as.stop',
];
