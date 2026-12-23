-- Owners see a reason code and run number, never a target, exception or recipient.
ALTER TABLE public.notices
  DROP CONSTRAINT notices_kind_check,
  DROP CONSTRAINT notices_detail_check,
  ADD CONSTRAINT notices_kind_check CHECK (kind IN ('shared','job_failed')),
  ADD CONSTRAINT notices_detail_check CHECK (
    CASE WHEN kind='shared' THEN detail='{}'::jsonb ELSE (
      count=1 AND num_nonnulls(report_id,dashboard_id,folder_id)=0
      AND jsonb_typeof(detail)='object'
      AND detail - 'runId' - 'reason' - 'kind' = '{}'::jsonb
      AND jsonb_typeof(detail->'runId')='number'
      AND (detail->>'runId') ~ '^[1-9][0-9]{0,9}$'
      AND detail->'runId' <= '2147483647'::jsonb
      AND detail->>'kind' IN ('report.run','alert','delivery')
      AND detail->>'reason' IN ('interrupted','provider','platform','database','cube','render','sender','time','error')
    ) IS TRUE END
  );

-- Schedules show their latest top-level result. Children are read separately.
CREATE INDEX job_runs_history_idx ON public.job_runs (schedule_id, id DESC) WHERE parent_id IS NULL;
CREATE INDEX job_runs_children_idx ON public.job_runs (parent_id, id DESC) WHERE parent_id IS NOT NULL;
