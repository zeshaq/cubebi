-- 0002 sessions: the server-side sessions of signed-in people (plan 1.3, package 1; ADR 0025). One row per session;
-- the browser holds only the cookie cubebi_session, whose SHA-256 is id_hash, so a copy of this table opens no
-- session. No ID token and no token in clear is stored: the refresh token is sealed (AES-256-GCM with a key derived
-- from CUBEBI_SESSION_KEY, id_hash as associated data). Rows are never backed up (the backup block leaves their data
-- out) and never restored (the restore block empties the table before the stack comes up).
-- Applied by platform/src/migrate.ts as bi_app, in one transaction with its schema_migrations row. Never edit this
-- file once it has been applied anywhere: a correction is a new migration.

CREATE TABLE public.sessions (
  id_hash        bytea       PRIMARY KEY CHECK (octet_length(id_hash) = 32), -- SHA-256 of the cookie value
  user_sub       text        NOT NULL CHECK (user_sub <> ''),
  idp_sid        text,                    -- Keycloak's session id (sid), for diagnosis and epic 1.5
  username       text        NOT NULL,    -- shown only (rule 2)
  display_name   text        NOT NULL DEFAULT '',
  email          text        NOT NULL DEFAULT '',
  claims         jsonb       NOT NULL DEFAULT '{}', -- groups, roles, country from the latest ID token (epic 1.4)
  csrf_token     text        NOT NULL,    -- 43 characters, base64url of 32 random bytes
  refresh_enc    bytea       NOT NULL,    -- the refresh token, AES-256-GCM, id_hash as associated data
  auth_time      timestamptz NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz NOT NULL DEFAULT now(),
  validated_at   timestamptz NOT NULL,    -- the last successful check with Keycloak
  next_check_at  timestamptz NOT NULL,    -- no check is started before this (one attempt at a time, S2)
  expires_at     timestamptz NOT NULL     -- least(created_at, auth_time) + 10 hours (S7)
);
CREATE INDEX sessions_user_sub_idx ON public.sessions (user_sub);
CREATE INDEX sessions_expires_at_idx ON public.sessions (expires_at);
