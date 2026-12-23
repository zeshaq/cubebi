-- Query metrics reported by the logger hook. Existing rows have no metrics.
ALTER TABLE public.query_log
  ADD COLUMN queue_wait_ms integer CHECK (queue_wait_ms >= 0),
  ADD COLUMN cache_hit boolean;
