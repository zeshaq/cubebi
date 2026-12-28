-- Keep the original acceptance time through handoff to job_runs.planned_for.
-- The old audit record has no issuer. If it expired or several issuers
-- share an owner and report, miss the request instead of sending stale mail.
ALTER TABLE public.report_deliveries ADD COLUMN pending_accepted_at timestamptz;
UPDATE public.report_deliveries d
SET pending_request_id=coalesce(pending_request_id,gen_random_uuid()),
    pending_accepted_at=coalesce((
      SELECT max(at) FROM public.audit_log
      WHERE action='delivery.now' AND outcome='ok' AND actor_sub=d.owner_sub AND object_id=d.report_id::text
      AND NOT EXISTS (
      SELECT 1 FROM public.report_deliveries other WHERE other.owner_sub=d.owner_sub
        AND other.report_id=d.report_id AND other.issuer<>d.issuer
    )
    ), now()-interval '6 hours 1 second')
WHERE run_now;
ALTER TABLE public.report_deliveries ADD CONSTRAINT delivery_pending_check CHECK (
  NOT run_now OR (pending_request_id IS NOT NULL AND pending_accepted_at IS NOT NULL)
);

-- A manual acceptance and a scheduled occurrence can have the exact same time.
-- Keep the separate unique index on unfinished parents for mutual exclusion.
DROP INDEX public.job_runs_parent_schedule_id_planned_for_idx;
CREATE UNIQUE INDEX job_runs_parent_schedule_id_planned_for_idx
  ON public.job_runs (schedule_id,planned_for) WHERE parent_id IS NULL AND schedule_id IS NOT NULL
    AND NOT (kind='delivery' AND trigger='now');
-- The old worker used tick time. Recover the preceding acceptance for work
-- still in the queue, without moving any run forward or changing completed times.
-- created_at is the tick transaction start and can predate the accepted
-- request. The old API blocked later manual requests while the run was queued.
UPDATE public.job_runs r
SET planned_for=least(r.planned_for,coalesce((
  SELECT max(a.at) FROM public.audit_log a WHERE a.action='delivery.now' AND a.outcome='ok'
    AND a.actor_sub=d.owner_sub AND a.object_id=d.report_id::text
    AND NOT EXISTS (
      SELECT 1 FROM public.report_deliveries other WHERE other.owner_sub=d.owner_sub
        AND other.report_id=d.report_id AND other.issuer<>d.issuer
    )
), now()-interval '6 hours 1 second'))
FROM public.report_deliveries d JOIN public.schedules s ON s.kind='delivery'
  AND s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
WHERE r.kind='delivery' AND r.trigger='now' AND r.status='queued'
  AND r.schedule_id=s.id AND r.target_id=d.id AND r.person_sub=d.owner_sub;
UPDATE public.job_runs SET request_id=gen_random_uuid()
  WHERE kind='delivery' AND trigger='now' AND request_id IS NULL;
CREATE UNIQUE INDEX job_runs_manual_delivery_idx ON public.job_runs (request_id)
  WHERE kind='delivery' AND trigger='now';

-- Preserve the outcome even when deletion cascades from a report. The schedule
-- FK detaches history after cancellation. Never claim a started send was cancelled.
CREATE OR REPLACE FUNCTION public.remove_delivery_schedule() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.run_now THEN
    INSERT INTO public.job_runs(person_sub,kind,target_id,planned_for,trigger,status,reason,ended_at,request_id)
    VALUES(OLD.owner_sub,'delivery',OLD.id,OLD.pending_accepted_at,'now','refused','target_gone',now(),OLD.pending_request_id);
  END IF;
  UPDATE public.job_runs r SET status='refused',reason='target_gone',ended_at=now()
    FROM public.schedules s WHERE s.kind='delivery' AND s.target_id=OLD.id
      AND s.owner_sub=OLD.owner_sub AND s.issuer=OLD.issuer
      AND r.schedule_id=s.id AND r.status='queued';
  DELETE FROM public.schedules WHERE kind='delivery' AND target_id=OLD.id
    AND owner_sub=OLD.owner_sub AND issuer=OLD.issuer;
  RETURN OLD;
END
$$;
