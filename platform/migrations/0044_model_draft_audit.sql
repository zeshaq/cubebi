-- A successful model draft save and its audit record commit together.
ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
  'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended',
  'chart.create', 'chart.update', 'chart.delete',
  'report.create', 'report.update', 'delivery.save', 'delivery.delete', 'delivery.now', 'report.delete', 'report.move', 'report.grant', 'alert.create', 'alert.delete', 'alert.check', 'alert.schedule', 'alert.unschedule', 'ai.check', 'chat.delete-all',
  'folder.create', 'folder.update', 'folder.delete', 'folder.move', 'folder.grant',
  'dashboard.create', 'dashboard.update', 'dashboard.publish', 'dashboard.restore', 'report.download', 'dashboard.download', 'dashboard.delete', 'dashboard.move', 'dashboard.grant',
  'dashboard.item.add', 'dashboard.item.update', 'dashboard.item.remove',
  'dashboard.preset.save', 'dashboard.preset.delete', 'dashboard.order',
  'dashboard.delivery.save', 'dashboard.delivery.delete', 'dashboard.delivery.now', 'dashboard.delivery.leave',
  'chat.schedule.save', 'chat.schedule.delete', 'chat.schedule.now', 'model.draft.save',
  'refused', 'view-as.start', 'view-as.stop'));
