-- A scheduled check has its own baseline. Manual checks cannot acknowledge a
-- daily crossing. Dropping the schedule also drops its private history.
ALTER TABLE public.schedules ADD COLUMN alert_state jsonb
  CHECK (alert_state IS NULL OR (kind='alert' AND state='active' AND jsonb_typeof(alert_state)='object'));

CREATE FUNCTION public.remove_alert_schedule() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.job_runs r SET status='refused',reason='target_gone',ended_at=now()
    FROM public.schedules s WHERE s.kind='alert' AND s.target_id=OLD.id
      AND s.owner_sub=OLD.owner_sub AND r.schedule_id=s.id AND r.status='queued';
  DELETE FROM public.schedules WHERE kind='alert' AND target_id=OLD.id AND owner_sub=OLD.owner_sub;
  RETURN OLD;
END
$$;
CREATE TRIGGER cleanup_alert AFTER DELETE ON public.report_alerts
  FOR EACH ROW EXECUTE FUNCTION public.remove_alert_schedule();

-- An alert notice is a pointer. Resolve its report and crossing with the
-- current owner's permissions at read time. No result is copied into notices.
ALTER TABLE public.notices
  DROP CONSTRAINT notices_kind_check,
  DROP CONSTRAINT notices_detail_check,
  ADD CONSTRAINT notices_kind_check CHECK (kind IN ('shared','job_failed','alert_fired')),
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
      ) ELSE (
        detail - 'runId' - 'reason' - 'kind' = '{}'::jsonb
        AND detail->>'kind' IN ('report.run','alert','delivery')
        AND detail->>'reason' IN ('interrupted','provider','platform','database','cube','render','sender','time','error')
      ) END
    ) IS TRUE END
  );
CREATE UNIQUE INDEX notices_alert_run ON public.notices ((detail->>'runId')) WHERE kind='alert_fired';

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
  'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended',
  'chart.create', 'chart.update', 'chart.delete',
  'report.create', 'report.update', 'delivery.save', 'delivery.delete', 'delivery.now', 'report.delete', 'report.move', 'report.grant', 'alert.create', 'alert.delete', 'alert.check', 'alert.schedule', 'alert.unschedule', 'ai.check', 'chat.delete-all',
  'folder.create', 'folder.update', 'folder.delete', 'folder.move', 'folder.grant',
  'dashboard.create', 'dashboard.update', 'dashboard.publish', 'dashboard.restore', 'report.download', 'dashboard.download', 'dashboard.delete', 'dashboard.move', 'dashboard.grant',
  'dashboard.item.add', 'dashboard.item.update', 'dashboard.item.remove',
  'dashboard.preset.save', 'dashboard.preset.delete', 'dashboard.order',
  'refused', 'view-as.start', 'view-as.stop'));
