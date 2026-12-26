-- The only AI provider disclosed before this migration was Anthropic.
-- Switching providers requires the owner to save the schedule again.
ALTER TABLE public.report_deliveries
  ADD COLUMN ai_provider text NOT NULL DEFAULT 'anthropic'
  CHECK (ai_provider IN ('anthropic', 'deepseek'));
