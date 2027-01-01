-- A prompt condition is part of one private report delivery. Its comparison
-- history is independent of every alert and is replaced with the schedule.
ALTER TABLE public.report_deliveries
  ADD COLUMN prompt_condition jsonb,
  ADD COLUMN condition_version integer,
  ADD COLUMN condition_context jsonb,
  ADD COLUMN condition_state jsonb,
  ADD CONSTRAINT delivery_condition_check CHECK (
    CASE WHEN prompt_condition IS NULL THEN
      num_nonnulls(condition_version,condition_context,condition_state)=0
    ELSE (
      report_id IS NOT NULL AND NOT email AND length(btrim(prompt))>0
      AND condition_version>0 AND jsonb_typeof(condition_context)='object'
      AND jsonb_typeof(prompt_condition)='object'
      AND prompt_condition - 'measure' - 'rule' = '{}'::jsonb
      AND jsonb_typeof(prompt_condition->'measure')='string'
      AND jsonb_typeof(prompt_condition->'rule')='object'
      AND (condition_state IS NULL OR jsonb_typeof(condition_state)='object')
    ) IS TRUE END
  );
