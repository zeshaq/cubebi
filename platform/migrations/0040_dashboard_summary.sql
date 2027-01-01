-- Existing dashboard links stay link-only. The optional approved description
-- and local report versions are private to a single owner's schedule.
ALTER TABLE public.report_deliveries
  ADD COLUMN dashboard_summary jsonb,
  DROP CONSTRAINT delivery_target_check,
  DROP CONSTRAINT delivery_answer_run_check,
  ADD CONSTRAINT delivery_target_check CHECK (
    CASE WHEN chat_context IS NOT NULL THEN (
      num_nonnulls(report_id,dashboard_id,dashboard_version,dashboard_view,dashboard_context,answer_version)=0
      AND jsonb_typeof(chat_context)='object'
      AND NOT email AND NOT inbox_reminder AND length(btrim(prompt))>0 AND prompt_condition IS NULL AND dashboard_summary IS NULL
      AND (num_nonnulls(answer,answer_context,answered_at)=0 OR (
        num_nonnulls(answer,answer_context,answered_at)=3 AND answer_context=chat_context
        AND octet_length(answer) BETWEEN 1 AND 16384
      ))
    ) IS TRUE
    WHEN report_id IS NOT NULL THEN
      dashboard_summary IS NULL AND (email OR length(prompt)>0) AND num_nonnulls(dashboard_id,dashboard_version,dashboard_view,dashboard_context)=0
    ELSE (
      dashboard_id IS NOT NULL AND dashboard_version>0
      AND length(dashboard_view)<=8000 AND dashboard_view ~ '^[A-Za-z0-9._~!''*()%=&-]*$'
      AND jsonb_typeof(dashboard_context)='object'
      AND NOT email AND prompt='' AND (
        (dashboard_summary IS NULL AND num_nonnulls(answer,answer_context,answer_version,answered_at)=0)
        OR (dashboard_summary IS NOT NULL AND jsonb_typeof(dashboard_summary)='object'
          AND dashboard_summary - 'dashboard' - 'sources' = '{}'::jsonb
          AND jsonb_typeof(dashboard_summary->'dashboard')='object'
          AND jsonb_typeof(dashboard_summary->'sources')='array'
          AND jsonb_array_length(dashboard_summary->'sources') BETWEEN 1 AND 40
          AND (num_nonnulls(answer,answer_context,answer_version,answered_at)=0 OR (
            num_nonnulls(answer,answer_context,answer_version,answered_at)=4
            AND answer_context=dashboard_context AND answer_version=dashboard_version
            AND octet_length(answer) BETWEEN 1 AND 16384
          ))
        )
      )
    ) IS TRUE END
  ),
  ADD CONSTRAINT delivery_answer_run_check CHECK (
    answer_run_id IS NULL
    OR (prompt<>'' AND report_id IS NOT NULL AND num_nonnulls(answer,answer_context,answer_version,answered_at)=4)
    OR (prompt<>'' AND chat_context IS NOT NULL AND num_nonnulls(answer,answer_context,answered_at)=3)
    OR (dashboard_summary IS NOT NULL AND num_nonnulls(answer,answer_context,answer_version,answered_at)=4)
  );
