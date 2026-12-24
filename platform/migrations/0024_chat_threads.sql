-- Only the owner's session can address a thread. Deleting it also deletes its tool history.
CREATE TABLE public.chat_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_sub text NOT NULL CHECK (owner_sub <> ''),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200 AND title ~ '\S'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_threads_history ON public.chat_threads (owner_sub, updated_at DESC, id DESC);

CREATE TABLE public.chat_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  thread_id uuid NOT NULL REFERENCES public.chat_threads(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('user', 'assistant', 'tool_call', 'tool_result')),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 131072),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX chat_messages_history ON public.chat_messages (thread_id, id);
