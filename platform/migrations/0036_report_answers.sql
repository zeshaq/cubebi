-- Only the most recent answer can be opened in the Inbox. Do not backfill
-- older answers or put report data, prompts or outputs into notification rows.
ALTER TABLE public.report_deliveries
  ADD COLUMN answer_run_id integer REFERENCES public.job_runs(id) ON DELETE SET NULL,
  ADD CONSTRAINT delivery_answer_run_check CHECK (
    answer_run_id IS NULL OR (report_id IS NOT NULL AND prompt<>'' AND
      num_nonnulls(answer,answer_context,answer_version,answered_at)=4)
  );

ALTER TABLE public.notices
  DROP CONSTRAINT notices_kind_check,
  DROP CONSTRAINT notices_detail_check,
  ADD CONSTRAINT notices_kind_check CHECK (kind IN ('shared','job_failed','alert_fired','dashboard_ready','report_answer')),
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
      ) WHEN kind IN ('dashboard_ready','report_answer') THEN (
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
CREATE UNIQUE INDEX notices_report_answer_run ON public.notices ((detail->>'runId')) WHERE kind='report_answer';
