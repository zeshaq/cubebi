-- Candidate answers for local evaluation. No copied prompts, rows or subjects.
-- The source answer and its conversation disappear together on deletion.
CREATE TABLE public.chat_feedback (
  message_id bigint PRIMARY KEY REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  vote text NOT NULL CHECK (vote IN ('up', 'down')),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500 AND reason ~ '\S'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
