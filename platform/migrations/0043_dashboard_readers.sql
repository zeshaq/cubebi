-- Extra readers receive a link to the published dashboard in their own
-- Inbox. The schedule owner still gets the personal view and is the only
-- possible destination of mail, dashboard files and generated answers.
ALTER TABLE public.report_deliveries
  ADD COLUMN dashboard_readers text[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT dashboard_readers_check CHECK (
    cardinality(dashboard_readers) = 0 OR (
      dashboard_id IS NOT NULL AND cardinality(dashboard_readers) BETWEEN 1 AND 19
      AND array_ndims(dashboard_readers) = 1 AND array_lower(dashboard_readers,1) = 1
      AND array_position(dashboard_readers,NULL) IS NULL
      AND NOT (owner_sub = ANY(dashboard_readers))
      AND octet_length(dashboard_readers::text) <= 1024
    ) IS TRUE
  );

-- An opt-out belongs to this sender, reader, install and dashboard. It
-- survives schedule replacement and recreation, but not dashboard deletion.
CREATE TABLE public.dashboard_reader_leaves (
  dashboard_id integer NOT NULL REFERENCES public.dashboards(id) ON DELETE CASCADE,
  owner_sub text NOT NULL,
  issuer text NOT NULL,
  person_sub text NOT NULL CHECK (person_sub <> owner_sub),
  left_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (dashboard_id,owner_sub,issuer,person_sub)
);

-- The same successful run has one notice per eligible reader, including its owner.
DROP INDEX public.notices_dashboard_run;
CREATE UNIQUE INDEX notices_dashboard_run ON public.notices (person_sub,(detail->>'runId'))
  WHERE kind='dashboard_ready';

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
  'chat.schedule.save', 'chat.schedule.delete', 'chat.schedule.now',
  'refused', 'view-as.start', 'view-as.stop'));
