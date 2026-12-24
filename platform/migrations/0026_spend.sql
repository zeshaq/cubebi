-- Pre-budget calls retain their recorded cost, with no retroactive reservations.
ALTER TABLE public.model_calls ADD COLUMN reserved_usd numeric(18,9) NOT NULL DEFAULT 0 CHECK (reserved_usd >= 0);
CREATE TABLE public.model_limits (
  user_sub text NOT NULL,
  at timestamptz NOT NULL DEFAULT statement_timestamp(),
  reason text NOT NULL CHECK (reason IN ('day','month','invalid'))
);
CREATE INDEX model_limits_at_idx ON public.model_limits (at);
