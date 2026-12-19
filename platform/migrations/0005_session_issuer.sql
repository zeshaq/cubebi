-- 0005 session issuer: every session carries the issuer of the identity provider it was made with (plan 1.4 package 4,
-- task 1.4.8; ADR 0035). The platform writes the configured issuer on every new session, and every statement that reads
-- or changes rows for use takes it (platform/src/sessionStore.ts), so a session made under one issuer is never loaded,
-- checked or revoked under another, and a refresh token is only ever sent to the provider it came from.
-- The existing sessions are deleted first: a frozen migration cannot know each install's issuer. Sessions live ten hours
-- at most and are never backed up, so everyone signs in once more. The column has no default, so a statement that
-- forgets the issuer is refused by the database. Going back to a version before this one does not bring the sessions
-- back, and its platform cannot write this table (redeploying an earlier commit is not a rollback of this migration).
-- Applied by platform/src/migrate.ts as bi_app, in one transaction with its schema_migrations row. Never edit this
-- file once it has been applied anywhere: a correction is a new migration.

DELETE FROM public.sessions;
ALTER TABLE public.sessions ADD COLUMN issuer text NOT NULL;
