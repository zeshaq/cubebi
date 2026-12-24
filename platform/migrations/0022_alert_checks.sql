-- The owner checks a saved alert as themselves. Definitions stay separate
-- from the rolling numeric observations and the edge detection state.
ALTER TABLE public.report_alerts
  ADD COLUMN generation integer NOT NULL DEFAULT 0 CHECK (generation >= 0),
  ADD COLUMN basis jsonb CHECK (jsonb_typeof(basis) = 'object'),
  ADD COLUMN check_state jsonb CHECK (jsonb_typeof(check_state) = 'object'),
  ADD COLUMN earlier jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(earlier) = 'array' AND jsonb_array_length(earlier) <= 30
    AND NOT jsonb_path_exists(earlier, 'strict $[*] ? (@.type() != "number")')
  );

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
  'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended',
  'chart.create', 'chart.update', 'chart.delete',
  'report.create', 'report.update', 'report.delete', 'report.move', 'report.grant', 'alert.create', 'alert.delete', 'alert.check',
  'folder.create', 'folder.update', 'folder.delete', 'folder.move', 'folder.grant',
  'dashboard.create', 'dashboard.update', 'dashboard.publish', 'dashboard.restore', 'report.download', 'dashboard.download', 'dashboard.delete', 'dashboard.move', 'dashboard.grant',
  'dashboard.item.add', 'dashboard.item.update', 'dashboard.item.remove',
  'dashboard.preset.save', 'dashboard.preset.delete', 'dashboard.order',
  'refused', 'view-as.start', 'view-as.stop'));
