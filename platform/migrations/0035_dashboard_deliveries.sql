-- One delivery ID space preserves existing schedule references, cancellation,
-- the manual queue and a single per-owner quota. A saved dashboard link has
-- no report, email, model prompt or answer. Only the owner can open it.
ALTER TABLE public.report_deliveries
  ALTER COLUMN report_id DROP NOT NULL,
  DROP CONSTRAINT report_deliveries_check,
  ADD COLUMN dashboard_id integer REFERENCES public.dashboards(id) ON DELETE CASCADE,
  ADD COLUMN dashboard_version integer,
  ADD COLUMN dashboard_view text,
  ADD COLUMN dashboard_context jsonb,
  ADD CONSTRAINT dashboard_delivery_owner UNIQUE (dashboard_id,owner_sub,issuer),
  ADD CONSTRAINT delivery_target_check CHECK (
    CASE WHEN report_id IS NOT NULL THEN
      (email OR length(prompt)>0) AND num_nonnulls(dashboard_id,dashboard_version,dashboard_view,dashboard_context)=0
    ELSE (
      dashboard_id IS NOT NULL AND dashboard_version>0
      AND length(dashboard_view)<=8000 AND dashboard_view ~ '^[A-Za-z0-9._~!''*()%=&-]*$'
      AND jsonb_typeof(dashboard_context)='object'
      AND NOT email AND prompt='' AND num_nonnulls(answer,answer_context,answer_version,answered_at)=0
    ) IS TRUE END
  );

-- Inbox records point at a successful run. Deleting or replacing the delivery
-- invalidates old links without retaining any copy of the saved controls.
ALTER TABLE public.notices
  DROP CONSTRAINT notices_kind_check,
  DROP CONSTRAINT notices_detail_check,
  ADD CONSTRAINT notices_kind_check CHECK (kind IN ('shared','job_failed','alert_fired','dashboard_ready')),
  ADD CONSTRAINT notices_detail_check CHECK (
    CASE WHEN kind='shared' THEN detail='{}'::jsonb ELSE (
      count=1 AND num_nonnulls(report_id,dashboard_id,folder_id)=0
      AND jsonb_typeof(detail)='object'
      AND jsonb_typeof(detail->'runId')='number'
      AND (detail->>'runId') ~ '^[1-9][0-9]{0,9}$'
      AND detail->'runId' <= '2147483647'::jsonb
      AND CASE WHEN kind='alert_fired' THEN (
        detail - 'runId' - 'alertId' = '{}'::jsonb
        AND jsonb_typeof(detail->'alertId')='number'
        AND (detail->>'alertId') ~ '^[1-9][0-9]{0,9}$'
        AND detail->'alertId' <= '2147483647'::jsonb
      ) WHEN kind='dashboard_ready' THEN (
        detail - 'runId' - 'deliveryId' = '{}'::jsonb
        AND jsonb_typeof(detail->'deliveryId')='number'
        AND (detail->>'deliveryId') ~ '^[1-9][0-9]{0,9}$'
        AND detail->'deliveryId' <= '2147483647'::jsonb
      ) ELSE (
        detail - 'runId' - 'reason' - 'kind' = '{}'::jsonb
        AND detail->>'kind' IN ('report.run','alert','delivery')
        AND detail->>'reason' IN ('interrupted','provider','platform','database','cube','render','sender','time','error')
      ) END
    ) IS TRUE END
  );
CREATE UNIQUE INDEX notices_dashboard_run ON public.notices ((detail->>'runId')) WHERE kind='dashboard_ready';

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
  'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended',
  'chart.create', 'chart.update', 'chart.delete',
  'report.create', 'report.update', 'delivery.save', 'delivery.delete', 'delivery.now', 'report.delete', 'report.move', 'report.grant', 'alert.create', 'alert.delete', 'alert.check', 'alert.schedule', 'alert.unschedule', 'ai.check', 'chat.delete-all',
  'folder.create', 'folder.update', 'folder.delete', 'folder.move', 'folder.grant',
  'dashboard.create', 'dashboard.update', 'dashboard.publish', 'dashboard.restore', 'report.download', 'dashboard.download', 'dashboard.delete', 'dashboard.move', 'dashboard.grant',
  'dashboard.item.add', 'dashboard.item.update', 'dashboard.item.remove',
  'dashboard.preset.save', 'dashboard.preset.delete', 'dashboard.order',
  'dashboard.delivery.save', 'dashboard.delivery.delete', 'dashboard.delivery.now',
  'refused', 'view-as.start', 'view-as.stop'));
