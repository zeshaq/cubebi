-- Saved conditions only. No schedules, check results or recipients.
CREATE TABLE public.report_alerts (
  id serial PRIMARY KEY,
  report_id integer NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
  owner_sub text NOT NULL CHECK (owner_sub <> ''),
  measure text NOT NULL CHECK (length(measure) BETWEEN 1 AND 255),
  rule jsonb NOT NULL CHECK (jsonb_typeof(rule) = 'object' AND
    (rule->>'kind' IN ('level', 'change', 'unusual')) IS TRUE),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX report_alerts_owner ON public.report_alerts(owner_sub, report_id);
CREATE INDEX report_alerts_report ON public.report_alerts(report_id);

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
  'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended',
  'chart.create', 'chart.update', 'chart.delete',
  'report.create', 'report.update', 'report.delete', 'report.move', 'report.grant', 'alert.create', 'alert.delete',
  'folder.create', 'folder.update', 'folder.delete', 'folder.move', 'folder.grant',
  'dashboard.create', 'dashboard.update', 'dashboard.publish', 'dashboard.restore', 'report.download', 'dashboard.download', 'dashboard.delete', 'dashboard.move', 'dashboard.grant',
  'dashboard.item.add', 'dashboard.item.update', 'dashboard.item.remove',
  'dashboard.preset.save', 'dashboard.preset.delete', 'dashboard.order',
  'refused', 'view-as.start', 'view-as.stop'));
