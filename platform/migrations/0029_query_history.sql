-- Partition by the immutable ID to retain the global key used by history links.
-- Every partition has time indexes for the rolling cutoff. No future partition
-- creation or maintenance role is required. Preserve the original sequence.
LOCK TABLE public.query_log IN ACCESS EXCLUSIVE MODE;
ALTER TABLE public.query_log RENAME TO query_log_old;
CREATE TABLE public.query_log (LIKE public.query_log_old INCLUDING DEFAULTS INCLUDING CONSTRAINTS)
  PARTITION BY HASH (id);
ALTER SEQUENCE public.query_log_id_seq OWNED BY public.query_log.id;
DO $partitions$
BEGIN
  FOR i IN 0..7 LOOP
    EXECUTE format('CREATE TABLE public.query_log_p%s PARTITION OF public.query_log
                    FOR VALUES WITH (MODULUS 8, REMAINDER %s)', i, i);
  END LOOP;
END
$partitions$;

-- Old payloads may include literals, dates or error text. Copy only metadata.
INSERT INTO public.query_log
  (id, at, request_id, status, event, api_type, user_sub, query, sql, duration_ms,
   used_pre_aggregations, db_type, error, queue_wait_ms, cache_hit)
SELECT id, at, request_id, status, event, api_type, user_sub,
       CASE WHEN query IS NOT NULL THEN '{"omitted":true,"reason":"legacy"}'::jsonb END,
       CASE WHEN sql IS NOT NULL THEN '[redacted]' END,
       duration_ms, used_pre_aggregations, db_type,
       CASE WHEN error IS NOT NULL THEN '[redacted]' END, queue_wait_ms, cache_hit
FROM public.query_log_old;
DROP TABLE public.query_log_old;
ALTER TABLE public.query_log ADD PRIMARY KEY (id);
CREATE INDEX query_log_at_idx ON public.query_log (at DESC, id DESC);
CREATE INDEX query_log_status_idx ON public.query_log (status, at DESC);
