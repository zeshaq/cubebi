-- One row per model call. Usage and cost are NULL when unknown; no prompts.
CREATE TABLE public.model_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_sub text NOT NULL,
  thread_id uuid,
  route text NOT NULL CHECK (route IN ('check', 'chat', 'analysis')),
  model text,
  attempts jsonb CHECK (jsonb_typeof(attempts) = 'array'),
  started_at timestamptz NOT NULL DEFAULT now(),
  duration_ms integer CHECK (duration_ms >= 0),
  input_tokens integer CHECK (input_tokens >= 0),
  output_tokens integer CHECK (output_tokens >= 0),
  cache_read_tokens integer CHECK (cache_read_tokens >= 0),
  cache_write_tokens integer CHECK (cache_write_tokens >= 0),
  cost_usd numeric(18,9) CHECK (cost_usd >= 0),
  stop_reason text,
  status text NOT NULL DEFAULT 'pending'
    CONSTRAINT model_calls_status_check CHECK (status IN ('pending', 'completed', 'failed'))
);
CREATE INDEX model_calls_started_at_idx ON public.model_calls (started_at);
CREATE INDEX model_calls_user_sub_started_at_idx ON public.model_calls (user_sub, started_at DESC);
