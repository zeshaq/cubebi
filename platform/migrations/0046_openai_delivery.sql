-- Keep each schedule's saved provider and the legacy Anthropic default.
ALTER TABLE public.report_deliveries
  DROP CONSTRAINT report_deliveries_ai_provider_check,
  ADD CONSTRAINT report_deliveries_ai_provider_check
    CHECK (ai_provider IN ('anthropic', 'deepseek', 'openai'));
