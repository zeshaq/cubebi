CREATE TABLE public.signed_out_everywhere (
  user_sub text PRIMARY KEY,
  at timestamptz NOT NULL
);
