-- A personal question is independent of Chat history, reports and dashboards.
-- Keep one ID space for the worker, queue, owner quota, cancellation and expiry.
ALTER TABLE public.report_deliveries
  ADD COLUMN chat_context jsonb,
  DROP CONSTRAINT delivery_target_check,
  DROP CONSTRAINT delivery_answer_run_check,
  ADD CONSTRAINT delivery_target_check CHECK (
    CASE WHEN chat_context IS NOT NULL THEN (
      num_nonnulls(report_id,dashboard_id,dashboard_version,dashboard_view,dashboard_context,answer_version)=0
      AND jsonb_typeof(chat_context)='object'
      AND NOT email AND NOT inbox_reminder AND length(btrim(prompt))>0 AND prompt_condition IS NULL
      AND (num_nonnulls(answer,answer_context,answered_at)=0 OR (
        num_nonnulls(answer,answer_context,answered_at)=3 AND answer_context=chat_context
        AND octet_length(answer) BETWEEN 1 AND 16384
      ))
    ) IS TRUE
    WHEN report_id IS NOT NULL THEN
      (email OR length(prompt)>0) AND num_nonnulls(dashboard_id,dashboard_version,dashboard_view,dashboard_context)=0
    ELSE (
      dashboard_id IS NOT NULL AND dashboard_version>0
      AND length(dashboard_view)<=8000 AND dashboard_view ~ '^[A-Za-z0-9._~!''*()%=&-]*$'
      AND jsonb_typeof(dashboard_context)='object'
      AND NOT email AND prompt='' AND num_nonnulls(answer,answer_context,answer_version,answered_at)=0
    ) IS TRUE END
  ),
  ADD CONSTRAINT delivery_answer_run_check CHECK (
    answer_run_id IS NULL OR (prompt<>'' AND (
      (report_id IS NOT NULL AND num_nonnulls(answer,answer_context,answer_version,answered_at)=4)
      OR (chat_context IS NOT NULL AND num_nonnulls(answer,answer_context,answered_at)=3)
    ))
  );
CREATE UNIQUE INDEX delivery_chat_owner ON public.report_deliveries(owner_sub,issuer)
  WHERE chat_context IS NOT NULL;

ALTER TABLE public.notices
  DROP CONSTRAINT notices_kind_check,
  DROP CONSTRAINT notices_detail_check,
  ADD CONSTRAINT notices_kind_check CHECK (kind IN ('shared','job_failed','alert_fired','dashboard_ready','report_answer','chat_answer')),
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
      ) WHEN kind IN ('dashboard_ready','report_answer','chat_answer') THEN (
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
CREATE UNIQUE INDEX notices_chat_answer_run ON public.notices ((detail->>'runId')) WHERE kind='chat_answer';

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
  'chat.schedule.save', 'chat.schedule.delete', 'chat.schedule.now',
  'refused', 'view-as.start', 'view-as.stop'));
