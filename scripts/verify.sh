#!/usr/bin/env bash
# Smoke test for a running cubebi stack. Run after every install, rebuild or upgrade:
#
#   ./scripts/verify.sh
#   ./scripts/verify.sh --scheduled-copy  # disposable PostgreSQL, alert checks and a real scheduled delivery to
#                                          # private Mailpit. Requires the built platform. No installed services.
#   ./scripts/verify.sh --ai-copy     # separate opt-in check on a reference-data rehearsal copy only.
#                                     # Writes fixture chats and usage there. No model request or key.
#   ./scripts/verify.sh --self-test   # the retry on "Continue wait", the env-file rule, the migrate checks, the
#                                     # proxy's host-list and header rules, where the internal token may be sent,
#                                     # the deployed-configuration rules, the access judge's refusal matcher
#                                     # (with the texts of tests/api/access-lib.mjs), the first administrator's
#                                     # role check, the audit log's and the folders' catalogue checks and realm
#                                     # cubebi's events settings on canned answers, and the scan for superuser sessions on bi_app on
#                                     # a planted tree in TMPDIR; no stack
#   ./scripts/verify.sh --deploy-only # only the five checks of "Deployed configuration" (below)
#   ./scripts/verify.sh --sockets-only # only the check of the listeners at the app's and the admin port (below): reads
#                                     # the host's listening-socket table, sends no request, runs no docker command,
#                                     # writes nothing. Its "All 1 checks passed" is not a verification of the stack.
#
# Exits non-zero if any check fails. Needs: bash, curl, docker, python3, sha256sum, ss (iproute2).
#
# The one address (plan 1.3 package 0, D-1.3-a and D-1.3-i): realm cubebi's issuer, read inside the network from
# <prefix>-platform, is CUBEBI_URL/auth/realms/cubebi, and the proxy and <prefix>-realm were given CUBEBI_URL as the
# app's public address; a page load on any other accepted name (localhost, [::1], 127.0.0.1 without the port or with
# another, the names of CUBEBI_ALLOWED_HOSTS) is a 307 with Cache-Control: no-store to the same path and query on
# CUBEBI_URL, while /api/health stays 200 there; /auth on any such name is the proxy's 403; Keycloak refuses an
# authorization request of bi-platform whose redirect_uri is on another port of 127.0.0.1 or on localhost ("Invalid
# parameter: redirect_uri", no redirect) and accepts the registered one. And nothing but 127.0.0.1 listens at the app's
# or the admin port: the host's listening-socket table, read with `ss -Hltn` (a read of the kernel's table; no file,
# no request), is split at the last ':' of each local address, and a listener at either port whose address is anything
# but exactly 127.0.0.1 ([::1], [::], *, 0.0.0.0, an address with a %device suffix) fails the check, as do a missing,
# failing or silent ss and (a positive control) a listing without 127.0.0.1 at both ports. A failure names the address
# and port, never a process. It detects a listener at the time of the run on this host only; it cannot prevent one
# between runs, nor see the machine of a person who comes in through an SSH tunnel. The positive control also fails
# when the proxy is down (--sockets-only included).
#
# Cube's SQL protocol is closed (plan 1.4 package 3, task 1.4.10, ADR 0029): a sign-in at cube:15432 from inside the
# network is refused with 28P01 for the old shared login (user cubebi, with the env file's CUBEJS_SQL_PASSWORD when it
# still has one, else a made-up password), for Cube's default user cube with a made-up password and with an empty one
# (sent by a small client in <prefix>-platform, since libpq never sends an empty password; an information line says
# whether the old-login sign-in sent the env file's password or a made-up one, never the value; a refused env file
# fails that check before anything is read or sent, and only the other two are sent); Cube's log, counted from before
# the sign-ins, then holds at least one more line with the refusal text of cube.js's checkSqlAuth for each sign-in Cube
# refused (three, or two after a refused env file); the logs of both Cube containers since their start hold no
# generated SQL password and no default SQL user warning (only counts are printed, never a line); nothing listens at
# the SQL API's former port (18454 live, 18554+10N on slot N's copy) and <prefix>-cube publishes only 4000/tcp; its
# environment sets no CUBEJS_SQL_USER, CUBEJS_SQL_PASSWORD or CUBEJS_SQL_SUPER_USER and does set CUBEJS_PG_SQL_PORT, the
# positive control that proves the listing was read (names only; an empty listing is "unreadable"); and the running
# cube.js defines a refusing checkSqlAuth and no checkAuth. The REST routes on the same SQL interface (cubesql,
# cubesql/params, convert-query, sql-filters) are checked with a token this script signs.
#
# Access policies on the sample model (plan 1.4 package 2, task 1.4.2, ADR 0030): with tokens this script signs inside
# <prefix>-platform for made-up apitest-verify-… subjects (only the subject, cubeCloud.groups, the country and, since
# plan 1.4 package 7, the role developer in cubebi.role), each of
# six identities (finance with country A, country A alone, all-countries, all-countries with finance, finance without
# a country, no group and no country; A is Germany) asks the view sales through load and cubesql, in shapes served by
# the pre-aggregation revenue_by_day and in shapes that are not (usedPreAggregations in the answer), and the answers are
# compared with the database's own sums for the same rows: only A's rows, or every row, or none; cost, gross_profit and
# gross_margin true for finance and null (masked) otherwise; a query of the masked measures alone gives nulls or an
# error, never a value. Also: orders_overview's order counts per identity; filtering on a masked measure gives no rows
# and ordering on it the same rows with the measure null; a cubesql __user switch is refused; a query naming the cube
# line_items is refused; filtering on another country (France) gives no rows; a token without cubeCloud, with a groups
# claim that is not a list or without one gets no rows and no error on either view; and rule 6 of the plan, by
# behaviour: every view meta lists for all-countries with finance gives no rows to no group and no country. Since the G1
# fix round (findings B1 and S1, D-1.4-b, the queryRewrite hook in cube.js): through cubesql, AVG, MIN, MAX,
# COUNT(DISTINCT) and SUM(...) FILTER (...) of each masked measure, in SELECT and HAVING, give null, an error or no rows
# for country A, all-countries (both without finance) and no country; SUM(1), COUNT(1) and COUNT(*) on each view give an
# error, nulls or (on orders_overview, where they read its measure count) the person own count. An error counts only
# when it holds one of the refusal texts ADR 0030 records for that check's kind (the hook's masked or member-less text,
# cubesql's two for an aggregate it cannot rewrite; since plan 1.4 package 6 also Cube's for a cube named instead of a
# view, with its HTTP status, and for a __user switch, and Cube Store's for the masked measures alone: the same texts
# as the authorisation test matrix in tests/api/access-lib.mjs, which --self-test compares); a time-out, a 401 or 403
# or any other error fails the check (G1 pass 2, a note). Since
# G1 pass 2 (S1, D-1.4-e): sales joined to a grouped subquery of orders_overview with cost in the join condition,
# inner and left, alone and beside country, gives the same three a refusal (the hook's join or masked text, or one of
# cubesql's two for a join it cannot send to Cube), never rows; a join on country alone answers country A with its
# revenue (finance with country A, country A); and the running queryRewrite in <prefix>-cube, called on four queries
# shaped as the gateway hands it subquery joins, refuses a condition naming a member the query names nowhere else
# (cubesql 1.8.35 does send one, for a join whose key is named only in ON: the authorisation test matrix's kind g,
# tests/api/access-matrix.mjs, pins those refusals per identity through cubesql; this call adds the shapes cubesql
# does not send, a masked measure in the condition among them); finance with country A
# still gets the database's MIN and MAX of cost; ordering by cost ascending and descending gives the same rows in channel
# order; an empty answer fails an identity that should see rows; and the masked measures alone give one null row per
# row of the pre-aggregation in the person's scope. The requests go in batches of 60 (each in one environment variable
# of the docker exec) and the answers to python on stdin; a batch that failed as a whole fails every access check, also
# when the other batches answered (G1 pass 2, a note), and so does a batch whose answer has an "error" key at all,
# whatever its text, an empty one included (plan 1.4 package 6, carried note 5). Only counts, "=" against the
# database, masks and error texts are printed.
#
# Deployed configuration (ADR 0024, task 1.2.5): no container of the stack mounts a host folder except <prefix>-db's
# db/init or the agent’s read-only agents directory, nor a volume whose name does not start with <prefix>- (an anonymous one included); <prefix>-cube and <prefix>-cube-refresh run the image <prefix>-cube:local; every container started from a
# cubebi-…:local image runs the image id that tag names now (an image rebuilt but not deployed fails); and the file
# list and SHA-256 of cube.js and every model file inside each Cube container equal those of the tree this script
# runs from, in both directions. A difference in that last comparison fails with CUBEBI_EXPECT_TREE=1 (set by the
# rehearsal, CI and the orchestrator's deploy) and is an information line otherwise (a branch's verify.sh run
# against a stack that runs another commit).
#
# Keycloak behind the proxy (ADR 0022, task 1.2.1): <prefix>-db-setup and <prefix>-realm exited 0; <prefix>-keycloak
# healthy and publishing no port; the proxy's admin listener published on CUBEBI_ADMIN_URL; master's issuer (read inside
# the network) is that URL; the temporary bootstrap admin is gone and the administrator signs in (kcadm.sh run with
# docker exec in <prefix>-keycloak, --no-config, the password passed by name); on a copy, no realm names a 1845x
# address; each database role is refused the other's database; no secret value of the env file (CUBEBI_SESSION_KEY
# among them; an env file without it fails) is in the logs of <prefix>-db, -db-setup, -realm, -keycloak, -proxy and
# -platform; the path guard and both allow-lists (hostile spellings, refused
# paths, the Host rule of the admin listener), with the proxy's own body; the forwarding headers a client sets
# (X-Forwarded-Port, -Prefix, -Ssl, Forwarded) and an upgrade offer do not change Keycloak's answer; both listeners
# speak HTTP/1.1 only; a login resource of master's login page answers 200 on the sign-in listener; the per-header
# rules for /auth against Keycloak's own answer; no access log.
#
# Realm cubebi (ADR 0023, task 1.2.2), the drift check, read with the same kcadm.sh runs: the realm records exactly the
# realm scripts of this tree (version and SHA-256 of each file, in the realm its header names) and master records none
# this tree lacks; realm cubebi is enabled, sslRequired external, registration off, no identity provider, the groups
# finance and all-countries and the roles admin, developer, explorer and viewer exist; the client bi-platform is confidential, standard flow only,
# PKCE S256, no implicit flow, direct grant, service account, device or CIBA grant, full scope off with the four roles in
# its scope, its redirect URIs exactly CUBEBI_PUBLIC_URL/api/auth/callback (the value <prefix>-realm was given) and its
# post-logout redirect CUBEBI_PUBLIC_URL/, its mappers exactly groups (full path off), country and roles into the ID
# token and userinfo, and its secret equal to KEYCLOAK_PLATFORM_CLIENT_SECRET of the env file (compared in memory, never
# printed); the user profile has country, one value, edited by administrators only, and unmanaged attributes are off.
# Package 4 of the 1.2 plan (tasks 1.2.3 and 1.2.4): realm cubebi has the password policy, brute-force detection and
# OTP policy of 0003_security.sh, its browser flow asks for a one-time code only of users who set one up, with WebAuthn
# disabled; its clients are exactly Keycloak's built-ins (account, account-console, admin-cli, broker,
# realm-management, security-admin-console) and bi-platform, and none allows a direct access grant; on a copy (any
# prefix but cubebi) the seventeen demo users of scripts/seed-users.sh exist, enabled, each with its country, its
# group (finance, all-countries for demo-admin alone, or none) and exactly its role of the four. Plan 1.4 package 2: the
# account the first-administrator marker names is in all-countries (a deleted account passes with an information line).
# Plan 1.5 package 1 (ADR 0031): that account holds the realm role admin among its effective realm roles (a deleted
# account passes with an information line; a failed read fails), so the built-in roles cannot lock the first
# administrator out of the admin role unnoticed. Plan 1.7 package 3 (realm script 0006, ADR 0032): realm cubebi has
# Keycloak's admin events on, their details (representations) off, no admin events expiration (the realm attribute
# adminEventsExpiration absent, and no attribute or top-level field whose name holds both "admin" and "expir" in any
# case; the attributes map must hold one of this tree's records, the proof that it was read) and login events off,
# each switch present as true or false. It is read from the same read of realm cubebi as the security settings, so it
# adds no sign-in. It finds the settings changed at its next run, not a clearing of the events themselves.
# The expected values are written in this script, not read from the realm scripts. A read that fails fails its check.
#
# No superuser session on bi_app (plan 1.1 package 11, ADR 0038), two checks: the scripts, the runbooks and db/ of this
# tree hold no psql, pg_dump or pg_restore that opens bi_app as cubebi_admin; and the read role cubebi_ops can read every
# table and sequence of bi_app's public schema and write nothing (asked of the catalogue, no write is attempted), has
# LOGIN alone and no password, belongs to no role and owns nothing, may not connect to warehouse or keycloak, and is
# refused over the network with a made-up password.
#
# Sign-in (plan 1.3 package 2, ADR 0025; none of these signs in, rule 7 of that plan): GET /api/auth/login answers 302 to
# realm cubebi's authorization endpoint with exactly the parameters the platform sends (PKCE S256, state and nonce of
# at least 43 characters, max_age 36000, no prompt), no-store and only the sealed sign-in cookie with its flags, and
# two such answers differ in state and challenge; with Host localhost:<port> it is a 302 to the one address with
# nothing set; the callback without a sign-in cookie is a 302 to the sign-in page with error=state and no session;
# GET /api/me without a cookie, with a made-up one (well formed, so it is looked up) and with two is 401; POST
# /api/auth/logout without a session is 401; realm cubebi's discovery document, read inside the network from <prefix>-platform, matches the platform's
# endpoint table row by row (the issuer, authorization, end-session and revocation endpoints public; token, keys,
# userinfo and introspection internal), and the platform was given the right Keycloak addresses; and a token request
# with a made-up code and the platform's own client credentials (sent from inside <prefix>-platform, the secret read
# there from its environment) answers invalid_grant, which shows Keycloak accepts the platform's secret. The drift
# check also pins realm cubebi's sign-in session settings (idle 1800 s, maximum 36000 s, remember-me off, refresh-token
# revocation off), no session setting on bi-platform, its client scopes without offline_access (realm script 0004) and no offline session.
#
# Sessions (plan 1.3 package 1, ADR 0025): bi_app has the table sessions, owned by bi_app, with exactly the columns of
# migration 0002 (written here); its only text or JSON columns are the identity, the names, the claims and the CSRF
# token, no row holds a JWT-shaped value in them, and every refresh_enc is a sealed value of version 1. Only column
# names and a count are read out, never a value. Package 5 adds signed_out_everywhere (owner and exact columns), the
# 30-minute idle limit, and a fail-closed count of rows more than 15 minutes past absolute expiry or 45 minutes idle.
#
# The audit log (plan 1.7 package 1, task 1.7.1, ADR 0032): four checks of bi_app's catalogue, never of the rows (they
# hold on an empty table and print no record): audit_log is owned by bi_app with exactly the columns of migration 0004;
# it carries exactly its three CHECK constraints, action as migration 0009 and object_type as 0008 left them, no other; its trigger audit_log_append_only is enabled
# ('O'), BEFORE, per statement, for exactly UPDATE, DELETE and TRUNCATE, with no column list and no WHEN condition
# (tgqual null), calling public.audit_log_append_only(), it is the table's only non-internal trigger, and the table has
# no rule in pg_rewrite (G1 pass 1 S1: a DO INSTEAD NOTHING rule, or a BEFORE INSERT row trigger that returns NULL, would
# make every audit insert store nothing without an error); and that function is plpgsql, returns trigger, and its
# source (pg_proc.prosrc) has the SHA-256 written here. The catalogue is read as six lines, one per key, and no
# catalogue string is printed as it is (G1 pass 2 S1): the trigger's function is compared in SQL and printed as a fixed
# word, every control character of every value becomes "?", and a readout that is not exactly the six keys, once each,
# in order, fails all four. This script writes no audit record: its callback request fails before any person is known,
# and its other requests to the platform carry no session (401).
#
# Folders (plan 1.6 package 2, task 1.6.2, ADR 0040): two checks of bi_app's catalogue, never of the rows (no name is
# printed), read as cubebi_ops: the table folders is owned by bi_app with exactly the columns, defaults, primary key and
# three CHECK constraints of migration 0008, and no unique constraint (a name may come twice); and reports and dashboards each have folder_id (int, nullable, no default),
# the three references to folders (a parent, a report's and a dashboard's folder) are validated and ON DELETE RESTRICT, so
# that no delete can take content with it, and each referencing column has its index, valid.
#
# Content permissions (plan 1.6 package 3, task 1.6.3, ADR 0041): one check of bi_app's catalogue, never of the rows (a grant names a
# person or a group), read as cubebi_ops: the table content_grants is owned by bi_app with exactly the columns, defaults,
# primary key, four CHECK constraints and indexes of migration 0009; one object and principal have at most one row, nulls
# counted as equal; its three references (folder, report, dashboard) are validated and ON DELETE CASCADE; and dashboards
# has owner_sub (text, nullable, no default).
#
# Per-person Cube tokens (plan 1.4 package 1, task 1.4.1, ADR 0028): the platform signs no shared Cube token. The built
# platform in the running container (/app/dist, read with grep inside <prefix>-platform; only a count comes back) holds
# no literal of the shared token's old subject, and no query_log row whose time is at or after the platform container's
# start names that subject (read through psql in <prefix>-db; only a count). Cube refuses an expired token signed with
# the right secret, next to one valid token signed the same way (a positive control): both signed inside
# <prefix>-platform with its own CUBEJS_API_SECRET, as the data checks' tokens are, and only the two statuses and
# Cube's error texts come back.
#
# API scopes per role inside Cube (plan 1.4 package 7, task 1.4.5, ADR 0034): every token this script signs names a role
# in cubebi.role, the lowest its requests need (the data checks' cubebi-verify and the access identities developer, for
# the sql scope of convert-query, sql-filters and the statements Cube pushes down; the valid twin of the expiry check
# viewer). The four token refusals (no token, not a JWT, the wrong secret, expired) are matched by status and Cube's
# token-refusal text, and the forged and the expired token name the role admin, so the scope refusal (also a 403)
# cannot keep them green on a Cube that stopped verifying tokens. No list of accepted refusals here holds the scope
# refusal's text. Signed inside <prefix>-platform for made-up apitest-verify-scope-… subjects: a token without a role is
# refused load and meta with "API scope is missing: data" and "…: meta"; a viewer token gets load and is refused sql; a
# developer token gets sql and is refused /graphql and pre-aggregations/jobs (posted with an empty body; the scope is
# checked before the body is read); one identity (Germany, outside finance) gets the same rows and the same masked
# members on load as viewer and as admin (only "same" comes back); and both Cube containers hold
# CUBEJS_DEFAULT_API_SCOPES=meta,data (printenv inside each; not a secret). These requests leave rows for their
# made-up subjects in the query log on every run, the five refusals among them. A run from a branch older than this
# package fails against a stack that has it (its tokens name no role), until main is merged into that branch.
#
# Default deny (plan 1.3 package 4): every data method/path pair (every pair of `ACCESS_SPECS`, the two view-as routes of plan 1.4
# package 8 and the four of the folders among them), without a cookie and with a
# made-up one, is 401 Not signed in; strict/case variants are 401 through the proxy and directly on the platform port;
# malformed and 2 MB unauthenticated bodies are 401 before the parser. Every non-GET uses id 0, {} or a made-up running
# query id, so it is harmless on an older open stack too (rule 8). The once-only owner check reads cubebi_first_admin
# (creation time and user id), the exact owner search and the marker's account: unreadable marker/read failure or two
# exact owners fails; missing, disabled or UPDATE_PASSWORD-pending is an information line.
#
# Variables (defaults describe the live stack): CUBEBI_PREFIX (container prefix, cubebi), CUBEBI_URL, CUBE_URL,
# CUBEBI_ADMIN_URL (the proxy's admin listener, http://127.0.0.1:18456), CUBEBI_SUBNET, CUBEBI_ENV_FILE (the .env the old SQL password and the Keycloak secrets are read from), CUBEBI_EXPECT_REFERENCE,
# CUBEBI_EXPECT_TREE and CUBEBI_EXPECT_HOSTS. CUBEBI_EXPECT_HOSTS=1 (set by the rehearsal and CI, which write two made-up names into the
# .env) says the proxy must have a CUBEBI_ALLOWED_HOSTS list: an empty one then fails the two checks of listed names
# instead of skipping them. Any prefix other than cubebi (a copy) implies it. Without
# CUBEBI_ENV_FILE the env file is the .env beside this script's tree, but only for the prefix cubebi: for any other
# prefix (a copy) the checks that read it fail without reading it (the first SQL protocol check, which then sends no
# password from a file, and the Keycloak checks that need a secret), so a live secret is never sent to a copy. For such a prefix CUBEBI_ENV_FILE must also lie in the folder the copy's <prefix>-db container was
# started from (its Compose working_dir label); any other file is refused in the same way, unread.
# `KEEP=1 ./scripts/rehearse-rebuild.sh` prints all six variables for its copy.
# Slots (plan 1.1 package 8): CUBEBI_SLOT must be the slot of the tree this script lies in (scripts/slots.sh; unset means
# slot 0 only in the main checkout while no slot worktree exists). The prefix and the four addresses must be exactly
# the live stack's or exactly this slot's copy's (cubebi-rbN on 18550+10N, 18551+10N, 18556+10N and
# 10.246.(11+20N).0/24); anything else is refused (exit 2) before anything is read or sent. Without CUBEBI_ENV_FILE the
# live prefix reads the main checkout's .env, also from a slot worktree.
# Data checks (plan 1.3 package 3, D-1.3-d): the queries of the semantic-layer and query-log checks (the
# pre-aggregation wait, the revenue total, the month and category queries, the meta read, cubesql, cubesql/params,
# convert-query, sql-filters, and
# the three deliberately failing queries) are sent from inside <prefix>-platform (docker exec, node) to
# http://cube:4000/cubejs-api/v1/… with a token signed there with the container's own CUBEJS_API_SECRET (subject
# cubebi-verify, one hour; the secret is read from process.env, never leaves the container and is on no command line;
# only Cube's answer is printed), never through the platform's routes; Cube's hook records them with user_sub
# cubebi-verify. The SQL protocol checks are the exception: a small client in <prefix>-platform (node) signs in at
# cube:15432 three times, and is refused each time (above). The query log is read through
# psql in <prefix>-db. The checks of the proxy path itself (an unlisted
# Cube endpoint, the query-cancel route and its id check, the request id the proxy mints) and of the reports API are in
# the API tests (tests/api/cube-proxy.test.mjs, tests/api/reports.test.mjs), which sign in.
#
# It only reads, apart from a handful of test queries (some deliberately failing; the REST ones sent from inside
# <prefix>-platform to Cube as above, the three refused SQL protocol sign-ins from inside <prefix>-platform at cube:15432) that are
# written to the query log and the Cube container log, three requests for master's sign-in page and one for realm cubebi's with bi-platform's
# registered redirect URI (Keycloak keeps a short-lived authentication session for each; no account or setting
# changes), two authorization requests of bi-platform that Keycloak refuses (no session), the requests of the sign-in
# checks above (two GETs of /api/auth/login, which write nothing: the sign-in state is a sealed cookie this script
# drops; one with another Host; a GET of the callback with a made-up code and state; three GETs of /api/me; one POST of
# /api/auth/logout without a session, which the platform answers 401 before anything else; plan 1.3 rule 8), one
# token request to Keycloak with a made-up code from inside <prefix>-platform (refused with invalid_grant; Keycloak
# stores nothing for it, login events being off, and may write one WARN line to its log per run), two GETs of Cube's
# meta from inside <prefix>-platform with a valid and an expired token (plan 1.4 package 1), the nine requests of the
# API scope checks (plan 1.4 package 7, from inside <prefix>-platform, recorded in the query log with their
# apitest-verify-scope-… subjects; five of them refused on purpose), the queries of the
# access-policy checks (plan 1.4 package 2: about a hundred, from inside <prefix>-platform, recorded in the query log
# with their apitest-verify-… subjects; some refused or answered with an error on purpose), sign-ins to master
# as the administrator (twenty-eight per run on the live stack, forty on a copy; each is a kcadm.sh run with --no-config inside <prefix>-keycloak, started with docker exec, the
# password passed by name only, so no token is written and no container is started, and each leaves a short-lived
# session in Keycloak until it idles out; no account or setting changes, and no admin event of realm cubebi, whose
# admin events record changes only, never a read: spike question 5 of plan 1.7 package 3), and POSTs of an empty batch to /internal/query-log that must be refused and store
# nothing (through the proxy, where it is 404 with the stack's own token and without one, and from inside the network,
# where the platform answers 403 to a missing or wrong token). It creates no file and no folder anywhere, not even a
# temporary one: response headers and bodies stay in shell variables, and the stack's internal token is read from
# <prefix>-platform into a variable and handed to curl on a pipe (-H @-), so it never appears on a command line, in a
# file or in the output. The token is sent only when CUBEBI_URL is http:// to 127.0.0.1 (not localhost) and its port is
# exactly the one <prefix>-proxy publishes; otherwise the four checks that would carry it fail without sending
# anything. When the pre-aggregation is built from nothing (after the
# first start, or after the Cube Store volume was recreated) it first waits (up to 5 minutes, plus the last request
# of at most 30 seconds) for the rollup. Any successful partial answer fails immediately. Every request has a time limit of 30 seconds.
set -uo pipefail

# CUBEBI_ENV_FILE is resolved where the caller stands, before the change of directory below.
ENV_FILE="${CUBEBI_ENV_FILE:-}"
[ -z "$ENV_FILE" ] || ENV_FILE="$(realpath -m -- "$ENV_FILE")"
cd "$(dirname "$0")/.."
# The slot binding (plan 1.1 package 8, scripts/slots.sh): CUBEBI_SLOT must be the slot of the tree this script lies in.
# shellcheck source=scripts/slots.sh
. scripts/slots.sh
slot_bind "$PWD" verify.sh || exit 2
# Defaults describe the standard install. scripts/rehearse-rebuild.sh overrides them for its temporary copy.
P="${CUBEBI_PREFIX:-cubebi}"
B="${CUBEBI_URL:-http://127.0.0.1:18450}"
# The admin listener of the proxy (Keycloak's admin console, ADR 0022): only 127.0.0.1 with its port is accepted.
A="${CUBEBI_ADMIN_URL:-http://127.0.0.1:18456}"
A_HOSTPORT="${A#*://}"; A_HOSTPORT="${A_HOSTPORT%%/*}"; A_PORT="${A_HOSTPORT##*:}"
# The permanent administrator of realm master, as docker-compose.yml names it for cubebi-realm (not a secret).
KC_ADMIN_USER=admin
KC_BOOT_USER=temp-admin
SUBNET="${CUBEBI_SUBNET:-10.246.10.0/24}"
# The long-running containers. Every check that runs `docker exec` in a container loops over this list.
CONTAINERS="$P-db $P-cubestore $P-cube $P-cube-refresh $P-platform $P-keycloak $P-proxy"
# The one-shot container that applies the migrations of bi_app before the platform starts (ADR 0020). It is
# checked apart: it must have exited with code 0, and nothing is run inside it.
MIGRATE="$P-migrate"
# The two one-shot containers of Keycloak (ADR 0022): its role and database, and the realm driver. Each must have
# exited with code 0; nothing is run inside them.
KC_ONE_SHOTS="$P-db-setup $P-realm"
# Fingerprint of the sample warehouse seeded with SEED_ANCHOR_DATE=2026-12-02 on the pinned Postgres image:
# customers/products/orders/order_items/revenue/md5(all orders).
REFERENCE_FP="6000/240/71480/179308/29432231.17/47b02cc75b56ce712340532b3e8ae846"

# slot_pairing_refusal: prints why and returns 1 unless the prefix and the four addresses are exactly the live stack's
# (cubebi, 18450, 18451, 18456, 10.246.10.0/24; from any slot's checkout, read-only) or exactly this slot's copy's
# (cubebi-rbN, 18550+10N, 18551+10N, 18556+10N, 10.246.(11+20N).0/24). One slot's prefix with another slot's ports, or
# the live prefix with a copy's, is refused before anything is read or sent (plan 1.1 package 8).
slot_pairing_refusal() {
  local want got copy
  copy="$(slot_copy_project "$SLOT")"
  if [ "$P" = cubebi ]; then
    [ "$SLOT_KIND" != copy ] || { echo "the live stack (CUBEBI_PREFIX cubebi) is verified from a checkout, not from the copy folder $SLOT_TREE"; return 1; }
    want="http://127.0.0.1:18450 http://127.0.0.1:18451 http://127.0.0.1:18456 10.246.10.0/24"
  elif [ "$P" = "$copy" ]; then
    want="http://127.0.0.1:$(slot_port "$SLOT" 18550) http://127.0.0.1:$(slot_port "$SLOT" 18551) http://127.0.0.1:$(slot_port "$SLOT" 18556) $(slot_copy_subnet "$SLOT")"
  else
    echo "CUBEBI_PREFIX=$P is neither the live stack (cubebi) nor slot $SLOT's copy ($copy)"; return 1
  fi
  got="${B%/} $(c="${CUBE_URL:-http://127.0.0.1:18451}"; printf '%s' "${c%/}") ${A%/} $SUBNET"
  [ "$got" = "$want" ] || {
    echo "CUBEBI_PREFIX=$P in slot $SLOT needs CUBEBI_URL, CUBE_URL, CUBEBI_ADMIN_URL and CUBEBI_SUBNET = $want; got $got"
    return 1; }
}
if [ "${1:-}" != --self-test ] && ! why="$(slot_pairing_refusal)"; then
  echo "verify.sh: refused: $why. Nothing was read or sent." >&2; exit 2
fi

# The published address (host:port), its host and its port, from CUBEBI_URL; the proxy publishes it (ADR 0021).
parse_url() { B_HOSTPORT="${B#*://}"; B_HOSTPORT="${B_HOSTPORT%%/*}"; B_PORT="${B_HOSTPORT##*:}"; B_HOST="${B_HOSTPORT%:*}"; }
parse_url
# The four response headers the proxy sets on every response, with their exact values (task 1.1.5).
CSP="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
SECURITY_HEADERS=("Content-Security-Policy|$CSP" "X-Content-Type-Options|nosniff" "Referrer-Policy|same-origin"
  "X-Frame-Options|DENY")

pass=0; fail=0
ok()   { pass=$((pass + 1)); printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
bad()  { fail=$((fail + 1)); printf '  \033[31mFAIL\033[0m  %s\n' "$1"; [ -n "${2:-}" ] && printf '        %s\n' "$2"; }
info() { printf '  ....  %s\n' "$1"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "expected '$3', got '$2'"; fi; }
code() { curl -s --max-time 30 -o /dev/null -w '%{http_code}' "$@"; }
# The env file (the old SQL password, the Keycloak secrets): CUBEBI_ENV_FILE if set; otherwise .env in this tree, for the live prefix
# cubebi only. For another prefix with no CUBEBI_ENV_FILE there is none, and nothing is read.
# In a slot worktree the .env is the main checkout's (a worktree has none; plan 1.1 package 8, step 3).
if [ -z "$ENV_FILE" ] && [ "$P" = cubebi ]; then ENV_FILE="$(slot_main_env)"; fi
env_value() { [ -n "$ENV_FILE" ] || return 0; grep -E "^$1=" "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2-; }
# db_dir: the folder the copy's database container was started from (Compose's working_dir label), or nothing.
db_dir() { docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$P-db" 2>/dev/null; }
# env_refusal: for the prefix cubebi, nothing (the env file is used as before). For any other prefix (a copy), the
# env file must lie directly in the folder $P-db was started from, after symbolic links are resolved; otherwise it
# prints why and returns 1, and the env file is neither read nor any password sent. This keeps a live .env, named by
# mistake, away from a copy. (--upgrade-from recreates $P-db from the target tree, whose bind mount differs, so its
# label names the target tree, whose .env the rehearsal names.)
env_refusal() {
  local d
  [ "$P" = cubebi ] && return 0
  if [ -z "$ENV_FILE" ]; then
    echo "no env file for prefix $P: set CUBEBI_ENV_FILE to the copy's own .env (KEEP=1 prints it); no password was sent"
    return 1
  fi
  d="$(db_dir)"
  if [ -z "$d" ]; then
    echo "the folder $P-db was started from could not be read, so CUBEBI_ENV_FILE cannot be checked; nothing was read or sent"
    return 1
  fi
  d="$(realpath -m -- "$d")"
  if [ "$(dirname -- "$ENV_FILE")" != "$d" ]; then
    echo "CUBEBI_ENV_FILE is not in $d, the folder $P-db was started from; nothing was read or sent"
    return 1
  fi
  return 0
}
# ---- Cube's SQL protocol is closed (plan 1.4 package 3, task 1.4.10, ADR 0029) ------------------------------------
# cube/cube.js's checkSqlAuth refuses every sign-in to the Postgres wire protocol at cube:15432 (the port stays set
# inside the container, because the REST routes cubesql, cubesql/params, convert-query and sql-filters run on the same
# SQL interface; it is not published). Cube answers a refused sign-in with 28P01 "password authentication failed" and
# writes the hook's text to its own log. PG_SIGNIN_JS signs in once, by hand, so that an empty password can be sent too
# (libpq never sends one): run in <prefix>-platform with node (inside the network), the user as its argument and the
# password in the environment variable PW (handed to docker as -e PW, never on a command line). It prints only
# "refused <SQLSTATE>", "SIGNED IN" or "unreadable: <why>", never the password.
PG_SIGNIN_JS='
const net = require("node:net");
const user = process.argv[2] || "";
const pw = process.env.PW || "";
const cstr = (s) => Buffer.concat([Buffer.from(s, "utf8"), Buffer.from([0])]);
const params = Buffer.concat([cstr("user"), cstr(user), cstr("database"), cstr("db"), Buffer.from([0])]);
const startup = Buffer.alloc(8 + params.length);
startup.writeInt32BE(startup.length, 0); startup.writeInt32BE(196608, 4); params.copy(startup, 8);
let said = false;
const say = (s) => { if (!said) { said = true; console.log(s); } sock.destroy(); };
const sock = net.connect(15432, "cube");
sock.setTimeout(30000, () => say("unreadable: timeout"));
sock.on("error", (e) => say(`unreadable: ${e.code || e.name}`));
sock.on("close", () => say("unreadable: closed without an answer"));
sock.on("connect", () => sock.write(startup));
let buf = Buffer.alloc(0);
sock.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  while (buf.length >= 5) {
    const type = String.fromCharCode(buf[0]); const len = buf.readInt32BE(1);
    if (buf.length < 1 + len) return;
    const body = buf.subarray(5, 1 + len); buf = buf.subarray(1 + len);
    if (type === "R" && body.readInt32BE(0) === 3) {
      const p = cstr(pw); const m = Buffer.alloc(5 + p.length);
      m.write("p", 0); m.writeInt32BE(4 + p.length, 1); p.copy(m, 5); sock.write(m);
    } else if (type === "R" && body.readInt32BE(0) === 0) {
      return say("SIGNED IN");
    } else if (type === "R") {
      return say(`unreadable: authentication request ${body.readInt32BE(0)}`);
    } else if (type === "E") {
      const code = body.toString("latin1").split("\0").find((f) => f[0] === "C");
      return say(`refused ${/^C[0-9A-Z]{5}$/.test(code || "") ? code.slice(1) : "unknown"}`);
    }
  }
});
'
# pg_signin <user> <password>: one sign-in at cube:15432 from inside <prefix>-platform; prints PG_SIGNIN_JS's answer.
pg_signin() {
  printf '%s' "$PG_SIGNIN_JS" | PW="$2" docker exec -i -e PW "$P-platform" node - "$1" 2>/dev/null ||
    echo "unreadable: docker exec in $P-platform failed"
}
# check_sql_protocol: the three refused sign-ins. The first uses the env file's CUBEJS_SQL_PASSWORD, the shared login's
# password before task 1.4.10 (an existing .env keeps the unused key; a new one has none, and then a made-up password is
# sent): under the env-file rule above, so a refused env file fails that check before anything is read or sent. An
# information line says which of the two it sent (never the value). The other two never read the env file and send
# only made-up or empty passwords. SQL_REFUSED is left at the number of sign-ins Cube answered with a refusal, so the
# log check below expects one line of the hook's text per refusal (a refused env file sends two sign-ins, not three).
S1="the SQL protocol refuses the old shared login (user cubebi, the env file's CUBEJS_SQL_PASSWORD or a made-up one): 28P01"
S2="the SQL protocol refuses Cube's default user cube with a made-up password: 28P01"
S3="the SQL protocol refuses user cube with an empty password (sent, not left out): 28P01"
check_sql_protocol() {
  local why oldpw answer
  SQL_REFUSED=0
  # sql_answer <title> <answer>: the check, and the refusal counted when Cube refused (any SQLSTATE).
  sql_answer() {
    case "$2" in "refused "*) SQL_REFUSED=$((SQL_REFUSED + 1)) ;; esac
    check "$1" "$2" "refused 28P01"
  }
  if why="$(env_refusal)"; then
    oldpw="$(env_value CUBEJS_SQL_PASSWORD)"
    if [ -n "$oldpw" ]; then
      info "the old-login check sends the env file's CUBEJS_SQL_PASSWORD (the value is not shown)"
    else
      info "the old-login check sends a made-up password: the env file ${ENV_FILE:-(none)} has no readable CUBEJS_SQL_PASSWORD"
    fi
    answer="$(pg_signin cubebi "${oldpw:-verify-sh-made-up-sql-password}")"
    unset oldpw
    sql_answer "$S1" "$answer"
  else
    bad "$S1" "$why (the two sign-ins below send only made-up and empty passwords)"
  fi
  sql_answer "$S2" "$(pg_signin cube verify-sh-made-up-sql-password)"
  sql_answer "$S3" "$(pg_signin cube "")"
}
# cube_log_count <container> <extended regex>: how many lines of the container's log since its start match (a number
# only; never a line, which could hold a generated password), or nothing when the log cannot be read.
cube_log_count() {
  local started logs
  started="$(docker inspect -f '{{.State.StartedAt}}' "$1" 2>/dev/null)" && [ -n "$started" ] || return 0
  logs="$(docker logs --since "$started" "$1" 2>&1)" || return 0
  printf '%s\n' "$logs" | grep -cE -- "$2"
}
# sql_env_answer: over the names of <prefix>-cube's environment (never a value), "<how many of CUBEJS_SQL_USER,
# CUBEJS_SQL_PASSWORD and CUBEJS_SQL_SUPER_USER are set> <how many CUBEJS_PG_SQL_PORT are set>", expected "0 1": the
# second number is the positive control, proof that the listing was read (G1 of package 3, S1). An empty listing (the
# container missing, docker failing, a template Docker no longer fills) prints "unreadable".
sql_env_answer() {
  local names
  names="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$P-cube" 2>/dev/null | cut -d= -f1 | grep -v '^$')"
  if [ -z "$names" ]; then echo unreadable; return 0; fi
  printf '%s %s\n' "$(printf '%s\n' "$names" | grep -cE '^CUBEJS_SQL_(USER|PASSWORD|SUPER_USER)$')" \
    "$(printf '%s\n' "$names" | grep -cxF CUBEJS_PG_SQL_PORT)"
}
# The refusal text of cube/cube.js's checkSqlAuth, as Cube writes it to its log on every refused sign-in.
HOOK_REFUSAL="The SQL protocol is closed in CubeBI"
# Cube's start-up warnings when it builds its default SQL check (no checkSqlAuth): a generated password, user cube.
GENERATED_PW="Cube has generated it|sqlPassword is required|sqlUser is required"

# same_cents A B: exit 0 if the two amounts agree to the cent (within 0.01), 1 if they differ, 2 if unreadable.
same_cents() { python3 -I -c "
import sys
from decimal import Decimal, InvalidOperation
try:
    a, b = Decimal(sys.argv[1]), Decimal(sys.argv[2])
except (InvalidOperation, IndexError):
    sys.exit(2)
sys.exit(0 if abs(a - b) <= Decimal('0.01') else 1)" "$1" "$2" 2>/dev/null; }
used_preaggs() { python3 -I -c "import json,sys; print(','.join(json.load(sys.stdin).get('usedPreAggregations', {}).keys()))" 2>/dev/null; }
PREAGG="prod_pre_aggregations.line_items_revenue_by_day"
# monthly_sum TOTAL < answer: prints the exact sum of the rows' revenue (decimal arithmetic, never floats) and
# exits 0 if, rounded to the cent, it equals TOTAL, 1 if it differs, 2 if the answer or TOTAL is unreadable or
# has no rows.
monthly_sum() { python3 -I -c "
import json, sys
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
try:
    total = Decimal(sys.argv[1])
    rows = json.load(sys.stdin)['data']
    values = [Decimal(str(r['sales.revenue'])) for r in rows]
except Exception:
    sys.exit(2)
if not rows or not total.is_finite() or not all(v.is_finite() for v in values):
    sys.exit(2)
s = sum(values, Decimal(0))
print(f'{s} in {len(values)} rows')
sys.exit(0 if s.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP) == total else 1)" "$1" 2>/dev/null; }

# Cube answers "Continue wait" while a query is still running; on a busy host that can outlast one request. The two
# checked pre-aggregation queries below therefore retry, every RETRY_PAUSE seconds, while the answer is "Continue
# wait". The bound is real: no request starts once RETRY_LIMIT seconds have passed (bash SECONDS), and each request
# is cut off after 30, so load_retry ends within RETRY_LIMIT + 30 seconds. An answer that is still "Continue wait"
# then fails its checks, saying so. load_retry sets LOAD_ANSWER and LOAD_TRIES, and fetch_load sets FETCHED: both run
# in this shell, not in $(...), so the self-test's stub can count requests and move the clock.
RETRY_LIMIT=30
RETRY_PAUSE=2
fetch_load() { FETCHED=$(cube_inside GET load "$1"); }
is_continue_wait() { case "$1" in *'"Continue wait"'*) return 0 ;; esac; return 1; }
load_retry() {
  local start=$SECONDS
  LOAD_ANSWER=""; LOAD_TRIES=0
  while :; do
    fetch_load "$1"; LOAD_ANSWER=$FETCHED; LOAD_TRIES=$((LOAD_TRIES + 1))
    is_continue_wait "$LOAD_ANSWER" || return 0
    [ $((SECONDS - start)) -ge "$RETRY_LIMIT" ] && return 0
    sleep "$RETRY_PAUSE"
    [ $((SECONDS - start)) -ge "$RETRY_LIMIT" ] && return 0
  done
}
STILL_WAITING="Cube still answered \"Continue wait\" when the retry stopped (limit ${RETRY_LIMIT}s)"

# Grouped by month with no date range, so it covers date-grouped queries (every dated chart) without depending on
# today's date. The rows must come from the day rollup and add up to the database total to the cent.
MQ='{"measures":["sales.revenue"],"timeDimensions":[{"dimension":"sales.ordered_at","granularity":"month"}]}'
M="revenue by month (no date range) is pre-aggregated and sums to the database total"
check_month() { # check_month <answer> <database total>: one check
  local answer="$1" total="$2" month_preagg month_sum month_rc
  month_preagg=$(echo "$answer" | used_preaggs)
  month_sum=$(echo "$answer" | monthly_sum "$total"); month_rc=$?
  if [ -z "$total" ]; then
    bad "$M" "the database total could not be read"
  elif is_continue_wait "$answer"; then
    bad "$M" "$STILL_WAITING"
  elif [ "$month_preagg" != "$PREAGG" ]; then
    bad "$M" "expected the query to be served from '$PREAGG', got '$month_preagg'"
  elif [ "$month_rc" -eq 0 ]; then
    ok "$M ($month_sum)"
  elif [ "$month_rc" -eq 1 ]; then
    bad "$M" "rows sum to $month_sum, database $total"
  else
    bad "$M" "$(echo "$answer" | head -c 200)"
  fi
}

# Grouped by category over the whole dataset, so the answer does not depend on today's date: 8 categories.
Q='{"measures":["sales.revenue"],"dimensions":["sales.category"]}'
C1="REST query returns data (8 rows, one per category)"
C2="query is served from the Cube Store pre-aggregation"
check_category() { # check_category <answer>: two checks
  local answer="$1" rows
  if is_continue_wait "$answer"; then
    bad "$C1" "$STILL_WAITING"; bad "$C2" "$STILL_WAITING"; return
  fi
  rows=$(echo "$answer" | python3 -I -c "import json,sys; print(len(json.load(sys.stdin).get('data', [])))" 2>/dev/null || echo 0)
  if [ "$rows" = 8 ]; then ok "$C1"
  else bad "$C1" "got $rows rows: $(echo "$answer" | head -c 200)"; fi
  check "$C2" "$(echo "$answer" | used_preaggs)" "$PREAGG"
}

# check_migrate <state> [container]: one check. <state> is "<status> <exit code>" of a one-shot container (default
# the migrate container) from docker inspect (or "missing"); it passes only for "exited 0".
check_migrate() {
  local c="${2:-$MIGRATE}"
  case "$1" in
    "exited 0") ok "$c exited with code 0" ;;
    exited\ *) bad "$c exited with code 0" "it exited with code ${1#exited }; see docker logs $c" ;;
    *) bad "$c exited with code 0" "its state is ${1:-unknown}" ;;
  esac
}
# newest_migration: reads file names on stdin (one per line) and prints the highest four-digit version among those
# named like 0001_name.sql, or nothing.
newest_migration() { grep -E '^[0-9]{4}_[a-z0-9][a-z0-9_]*\.sql$' | LC_ALL=C sort | tail -n 1 | cut -c1-4; }
# check_schema_version <newest file in the image> <newest version in schema_migrations>: one check.
SV="bi_app is at the newest migration in the platform image"
check_schema_version() {
  if [ -z "$1" ]; then bad "$SV" "no migration file could be read in $P-platform:/app/migrations"
  elif [ -z "$2" ]; then bad "$SV" "schema_migrations in bi_app could not be read or is empty"
  elif [ "$1" = "$2" ]; then ok "$SV ($2)"
  else bad "$SV" "the image's newest file is $1, schema_migrations is at $2"; fi
}

# The audit log (migration 0004_audit_log.sql, plan 1.7 package 1, ADR 0032). The platform's own role owns the table, so
# the append-only rule rests on the trigger, which that role could disable, drop or replace: these checks catch each on
# every run. Written here, not read from the migration (the self-test compares the function's hash with the file of this
# tree). They read the catalogue only, so they hold on an empty table and never print a record.
AUDIT_COLUMNS="id bigint not null identity always,at timestamp with time zone not null default now()"
AUDIT_COLUMNS+=",actor_sub text not null,actor_name text not null,action text not null,outcome text not null"
AUDIT_COLUMNS+=",object_type text null,object_id text null,detail jsonb not null default '{}'::jsonb"
AUDIT_ACTIONS_SQL="'sign-in'::text, 'sign-in-failed'::text, 'sign-out'::text, 'sign-out-everywhere'::text"
AUDIT_ACTIONS_SQL+=", 'session-ended'::text, 'chart.create'::text, 'chart.update'::text, 'chart.delete'::text"
# Migration 0007_reports.sql (plan 1.6 package 1, ADR 0039) replaced both this constraint and the object type's by ones
# that add the report's (after the chart's, which stay: their rows are kept forever), and 0008_folders.sql (plan 1.6
# package 2, ADR 0040) those by ones that add the folder's. 0009_content_permissions.sql (plan 1.6 package 3, ADR 0041)
# replaced the action's again, by one that adds the moves and the grants.
AUDIT_ACTIONS_SQL+=", 'report.create'::text, 'report.update'::text, 'delivery.save'::text, 'delivery.delete'::text, 'delivery.now'::text, 'report.delete'::text, 'report.move'::text, 'report.grant'::text"
AUDIT_ACTIONS_SQL+=", 'alert.create'::text, 'alert.delete'::text, 'alert.check'::text, 'alert.schedule'::text, 'alert.unschedule'::text, 'ai.check'::text, 'chat.delete-all'::text"
AUDIT_ACTIONS_SQL+=", 'folder.create'::text, 'folder.update'::text, 'folder.delete'::text, 'folder.move'::text, 'folder.grant'::text"
AUDIT_ACTIONS_SQL+=", 'dashboard.create'::text, 'dashboard.update'::text, 'dashboard.publish'::text, 'dashboard.restore'::text, 'report.download'::text, 'dashboard.download'::text, 'dashboard.delete'::text, 'dashboard.move'::text, 'dashboard.grant'::text"
AUDIT_ACTIONS_SQL+=", 'dashboard.item.add'::text, 'dashboard.item.update'::text, 'dashboard.item.remove'::text"
AUDIT_ACTIONS_SQL+=", 'dashboard.preset.save'::text, 'dashboard.preset.delete'::text, 'dashboard.order'::text, 'dashboard.delivery.save'::text, 'dashboard.delivery.delete'::text, 'dashboard.delivery.now'::text, 'dashboard.delivery.leave'::text, 'chat.schedule.save'::text, 'chat.schedule.delete'::text, 'chat.schedule.now'::text, 'model.draft.save'::text"
AUDIT_ACTIONS_SQL+=", 'model.review.submit'::text, 'model.review.approve'::text, 'model.review.reject'::text, 'model.review.publish'::text, 'refused'::text"
# Migration 0006_view_as.sql (plan 1.4 package 8, ADR 0036) replaced the constraint by one that also lists these two.
AUDIT_ACTIONS_SQL+=", 'view-as.start'::text, 'view-as.stop'::text"
AUDIT_CHECKS="audit_log_action_check CHECK ((action = ANY (ARRAY[$AUDIT_ACTIONS_SQL])))"
AUDIT_CHECKS+=" ; audit_log_object_type_check CHECK ((object_type = ANY (ARRAY['chart'::text, 'report'::text, 'folder'::text, 'dashboard'::text, 'dashboard_item'::text, 'dashboard_preset'::text, 'route'::text])))"
AUDIT_CHECKS+=" ; audit_log_outcome_check CHECK ((outcome = ANY (ARRAY['ok'::text, 'refused'::text, 'failed'::text])))"
AUDIT_TRIGGER="enabled=O timing=BEFORE level=statement events=UPDATE,DELETE,TRUNCATE columns=none when=none function=public.audit_log_append_only()"
# How many non-internal triggers (audit_log_append_only alone) and rewrite rules (none) the table has (G1 pass 1 S1).
AUDIT_OTHERS="triggers=1 rules=0"
# The SHA-256 of the function's source (pg_proc.prosrc: the text between the migration's two $$).
AUDIT_FUNCTION_SHA=83a10454a2c9d10ffdd28c6ccda8372ad7af15397f0e4144ce83fac4ebb75148
AUDIT_FUNCTION="language=plpgsql returns=trigger source=$AUDIT_FUNCTION_SHA"
# audit_log_readout: six lines "<key>|<value>" read from bi_app's catalogue, in this order: owner, columns, checks,
# trigger, others (the counts of the table's non-internal triggers and of its rules), function; "none" for a part that
# does not exist; nothing on failure. No catalogue string is printed as it is (G1 pass 2 S1): the trigger's function is
# compared in SQL (tgfoid against to_regprocedure of the one name) and printed as a fixed word, and every control
# character (CR and LF among them) in every value becomes "?", which none of the expected values holds, so a name with
# a line break can neither add a line nor read as a name without one.
# It runs with a search path of pg_catalog only (PGOPTIONS; G1 pass 3 S1). A setting the client sends at connection
# holds against every ALTER DATABASE or ALTER ROLE ... SET, so every function, operator and type the readout names
# resolves in pg_catalog and nothing in public, where bi_app can create them: no operator or function of bi_app's can
# answer one of its comparisons, casts or concatenations. The outer WHERE (written with OPERATOR(pg_catalog.=)) returns
# no line, so all four checks fail, when that search path is not in force; and every comparison and concatenation has
# operands of one type (oid with oid, integer with integer, text with text), so pg_catalog has an exact match for each
# even without it. It still sees only the catalogue at the moment it runs (ADR 0032: a change undone between two runs
# is not found).
AUDIT_KEYS=$'owner\ncolumns\nchecks\ntrigger\nothers\nfunction'
audit_log_readout() {
  docker exec -e PGOPTIONS='-c search_path=pg_catalog' "$P-db" psql -X -U cubebi_ops -d bi_app -At -c "with t as (select to_regclass('public.audit_log')::oid as oid)
    select r.k || '|' || regexp_replace(r.v, '[[:cntrl:]]', '?', 'g') from ( -- the first row sets the types: text, not name (63 bytes)
    select 1 as n, 'owner'::text as k, coalesce((select pg_get_userbyid(relowner)::text from pg_class where oid = (select oid from t)), 'none') as v
    union all select 2, 'columns', coalesce((select string_agg(a.attname::text || ' ' || format_type(a.atttypid, a.atttypmod) ||
        case when a.attnotnull then ' not null' else ' null' end || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') ||
        case a.attidentity when 'a' then ' identity always' when 'd' then ' identity by default' else '' end, ',' order by a.attnum)
      from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
      where a.attrelid = (select oid from t) and a.attnum > 0 and not a.attisdropped), 'none')
    union all select 3, 'checks', coalesce((select string_agg(conname::text || ' ' || pg_get_constraintdef(oid), ' ; ' order by conname)
      from pg_constraint where conrelid = (select oid from t) and contype = 'c'), 'none')
    union all select 4, 'trigger', coalesce((select 'enabled=' || tr.tgenabled::text ||
        ' timing=' || case when tr.tgtype::integer & 2 = 2 then 'BEFORE' when tr.tgtype::integer & 64 = 64 then 'INSTEAD' else 'AFTER' end ||
        ' level=' || case when tr.tgtype::integer & 1 = 1 then 'row' else 'statement' end ||
        ' events=' || concat_ws(',', case when tr.tgtype::integer & 4 = 4 then 'INSERT' end, case when tr.tgtype::integer & 16 = 16 then 'UPDATE' end,
          case when tr.tgtype::integer & 8 = 8 then 'DELETE' end, case when tr.tgtype::integer & 32 = 32 then 'TRUNCATE' end) ||
        ' columns=' || coalesce(nullif(tr.tgattr::text, ''), 'none') ||
        ' when=' || case when tr.tgqual is null then 'none' else 'set' end ||
        ' function=' || case when tr.tgfoid = to_regprocedure('public.audit_log_append_only()')::oid
          then 'public.audit_log_append_only()' else 'another' end
      from pg_trigger tr where tr.tgrelid = (select oid from t) and tr.tgname = 'audit_log_append_only'), 'none')
    union all select 5, 'others', 'triggers=' || (select count(*) from pg_trigger where tgrelid = (select oid from t) and not tgisinternal)::text ||
        ' rules=' || (select count(*) from pg_rewrite where ev_class = (select oid from t))::text
    union all select 6, 'function', coalesce((select 'language=' || l.lanname::text || ' returns=' || format_type(p.prorettype, null::integer) ||
        ' source=' || encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex')
      from pg_proc p join pg_language l on l.oid = p.prolang where p.oid = to_regprocedure('public.audit_log_append_only()')::oid), 'none')
    ) r where pg_catalog.current_setting('search_path') operator(pg_catalog.=) 'pg_catalog'::pg_catalog.text order by r.n" 2>/dev/null
}
# audit_log_keys <readout>: the key of each line, one per line ("?" for a line that has none).
audit_log_keys() { printf '%s\n' "$1" | sed -e 's/^\([a-z]*\)|.*$/\1/' -e t -e 's/.*/?/'; }
# audit_log_part <readout> <key>: the value of one line of the readout, or nothing.
audit_log_part() { printf '%s\n' "$1" | sed -n "s/^$2|//p" | head -n 1; }
# audit_log_checks <readout>: the four checks of the audit log on a readout (the self-test passes canned ones). A readout
# that is not exactly the six keys, once each, in order, fails all four (G1 pass 2 S1).
AL_C1="bi_app has the table audit_log, owned by bi_app, with exactly the columns of migration 0004"
AL_C2="audit_log carries exactly the CHECK constraints of migrations 0004, 0008 and 0009 (action as 0009 and object_type as 0008 replaced them, outcome), no other"
AL_C3="audit_log's trigger audit_log_append_only is enabled, BEFORE, per statement, for exactly UPDATE, DELETE and TRUNCATE, with no column list and no WHEN condition, calling public.audit_log_append_only(); it is the table's only trigger, and the table has no rule"
AL_C4="public.audit_log_append_only() is the migration's: plpgsql, returns trigger, its source's SHA-256 pinned here"
audit_log_checks() {
  local r="$1" owner columns why c
  if [ -z "$r" ] || [ "$(audit_log_keys "$r")" != "$AUDIT_KEYS" ]; then
    why="the catalogue could not be read"
    [ -z "$r" ] || why="the catalogue readout is not exactly its six lines (owner, columns, checks, trigger, others, function), once each, in that order"
    for c in "$AL_C1" "$AL_C2" "$AL_C3" "$AL_C4"; do bad "$c" "$why"; done
    return 0
  fi
  owner="$(audit_log_part "$r" owner)"; columns="$(audit_log_part "$r" columns)"
  check "$AL_C1" "$owner|$columns" "bi_app|$AUDIT_COLUMNS"
  check "$AL_C2" "$(audit_log_part "$r" checks)" "$AUDIT_CHECKS"
  check "$AL_C3" "$(audit_log_part "$r" trigger) $(audit_log_part "$r" others)" "$AUDIT_TRIGGER $AUDIT_OTHERS"
  check "$AL_C4" "$(audit_log_part "$r" function)" "$AUDIT_FUNCTION"
}

# The folders (migration 0008_folders.sql, plan 1.6 package 2, ADR 0040). Written here, not read from the migration.
FOLDERS_TABLE="bi_app;id integer not null default nextval('public.folders_id_seq'::regclass),name text not null"
FOLDERS_TABLE+=",parent_id integer null,owner_sub text not null"
FOLDERS_TABLE+=",created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now()"
FOLDERS_TABLE+=",workbook_tabs integer[] null"
FOLDERS_TABLE+=";folders_name_length_check CHECK ((char_length(name) <= 200))"
FOLDERS_TABLE+=" ; folders_name_not_blank_check CHECK ((name ~ '\S'::text))"
FOLDERS_TABLE+=" ; folders_not_own_parent_check CHECK ((parent_id <> id)) ; folders_pkey PRIMARY KEY (id)"
FOLDERS_PLACES="dashboards.folder_id integer null,reports.folder_id integer null"
FOLDERS_PLACES+=";dashboards_folder_id_fkey on dashboards validated FOREIGN KEY (folder_id) REFERENCES public.folders(id) ON DELETE RESTRICT"
FOLDERS_PLACES+=" ; folders_parent_id_fkey on folders validated FOREIGN KEY (parent_id) REFERENCES public.folders(id) ON DELETE RESTRICT"
FOLDERS_PLACES+=" ; notices_folder_id_fkey on notices validated FOREIGN KEY (folder_id) REFERENCES public.folders(id) ON DELETE SET NULL"
FOLDERS_PLACES+=" ; reports_folder_id_fkey on reports validated FOREIGN KEY (folder_id) REFERENCES public.folders(id) ON DELETE RESTRICT"
FOLDERS_PLACES+=";dashboards_folder_id_idx valid btree (folder_id) ; folders_parent_id_idx valid btree (parent_id) ; reports_folder_id_idx valid btree (folder_id)"
FO_C1="bi_app has the table folders, owned by bi_app, with exactly the columns, defaults, primary key and checks (own parent, blank name, 200 characters) of migrations 0008 and 0021, and no unique constraint"
FO_C2="reports and dashboards have folder_id (nullable), the three indexed content references restrict deletion and notices clear the reference (0008, 0017)"
# folders_readout: two lines "<key>|<value>" (table, places) read from bi_app's catalogue, or nothing on failure. As
# audit_log_readout: a search path of pg_catalog only, and every control character of a value becomes "?". The reference
# of content_grants to folders is left out here: grants_check holds it.
folders_readout() {
  docker exec -e PGOPTIONS='-c search_path=pg_catalog' "$P-db" psql -X -U cubebi_ops -d bi_app -At -c "with t as (
      select to_regclass('public.folders')::oid as f, to_regclass('public.reports')::oid as r, to_regclass('public.dashboards')::oid as d),
    cols as (select a.attrelid, a.attnum::integer as attnum, c.relname::text as rel, a.attname::text as col, a.attname::text || ' ' ||
        format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else ' null' end ||
        coalesce(' default ' || pg_get_expr(ad.adbin, ad.adrelid), '') as def
      from pg_attribute a join pg_class c on c.oid = a.attrelid left join pg_attrdef ad on ad.adrelid = a.attrelid and ad.adnum = a.attnum
      where a.attnum > 0 and not a.attisdropped)
    select x.k || '|' || regexp_replace(x.v, '[[:cntrl:]]', '?', 'g') from (
    select 1 as n, 'table'::text as k, concat_ws(';', coalesce((select pg_get_userbyid(relowner)::text from pg_class where oid = (select f from t)), 'none'),
        coalesce((select string_agg(def, ',' order by attnum) from cols where attrelid = (select f from t)), 'none'),
        coalesce((select string_agg(conname::text || ' ' || pg_get_constraintdef(oid), ' ; ' order by conname::text collate \"C\")
          from pg_constraint where conrelid = (select f from t) and contype in ('c', 'p', 'u')), 'none')) as v
    union all select 2, 'places', concat_ws(';',
        coalesce((select string_agg(rel || '.' || def, ',' order by rel) from cols
          where col = 'folder_id' and (attrelid = (select r from t) or attrelid = (select d from t))), 'none'),
        coalesce((select string_agg(k.conname::text || ' on ' || c.relname::text || case when k.convalidated then ' validated ' else ' not validated ' end ||
            pg_get_constraintdef(k.oid), ' ; ' order by k.conname::text collate \"C\")
          from pg_constraint k join pg_class c on c.oid = k.conrelid where k.contype = 'f' and k.confrelid = (select f from t)
            and k.conrelid is distinct from to_regclass('public.content_grants')::oid), 'none'),
        coalesce((select string_agg(ic.relname::text || case when i.indisvalid then ' valid ' else ' not valid ' end ||
            regexp_replace(pg_get_indexdef(i.indexrelid), '^.* USING ', ''), ' ; ' order by ic.relname::text collate \"C\")
          from pg_index i join pg_class ic on ic.oid = i.indexrelid join cols on cols.attrelid = i.indrelid and cols.attnum = i.indkey[0]::integer
          where cols.col = 'parent_id' and i.indrelid = (select f from t)
             or cols.col = 'folder_id' and (i.indrelid = (select r from t) or i.indrelid = (select d from t))), 'none'))
    ) x where pg_catalog.current_setting('search_path') operator(pg_catalog.=) 'pg_catalog'::pg_catalog.text order by x.n" 2>/dev/null
}
# folders_checks <readout>: the two checks on a readout (the self-test passes canned ones). A readout that is not exactly
# the two keys, in order, fails both.
folders_checks() {
  if [ "$(audit_log_keys "$1")" != $'table\nplaces' ]; then
    bad "$FO_C1" "the catalogue could not be read"; bad "$FO_C2" "the catalogue could not be read"
    return 0
  fi
  check "$FO_C1" "$(audit_log_part "$1" table)" "$FOLDERS_TABLE"
  check "$FO_C2" "$(audit_log_part "$1" places)" "$FOLDERS_PLACES"
}

# Content permissions (migration 0009_content_permissions.sql, plan 1.6 package 3, ADR 0041). Written here, not read from the migration.
GRANTS_TABLE="bi_app;id integer not null default nextval('public.content_grants_id_seq'::regclass),folder_id integer null,report_id integer null"
GRANTS_TABLE+=",dashboard_id integer null,principal_type text not null,principal text not null,level text not null,created_by text null"
GRANTS_TABLE+=",created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now()"
GRANTS_TABLE+=";content_grants_dashboard_id_fkey validated FOREIGN KEY (dashboard_id) REFERENCES public.dashboards(id) ON DELETE CASCADE"
GRANTS_TABLE+=" ; content_grants_folder_id_fkey validated FOREIGN KEY (folder_id) REFERENCES public.folders(id) ON DELETE CASCADE"
GRANTS_TABLE+=" ; content_grants_level_check validated CHECK ((level = ANY (ARRAY['view'::text, 'edit'::text, 'full'::text])))"
GRANTS_TABLE+=" ; content_grants_object_principal_key validated UNIQUE NULLS NOT DISTINCT (folder_id, report_id, dashboard_id, principal_type, principal)"
GRANTS_TABLE+=" ; content_grants_one_object_check validated CHECK ((num_nonnulls(folder_id, report_id, dashboard_id) = 1))"
GRANTS_TABLE+=" ; content_grants_pkey validated PRIMARY KEY (id)"
GRANTS_TABLE+=" ; content_grants_principal_check validated CHECK (((principal = ''::text) = (principal_type = 'everyone'::text)))"
GRANTS_TABLE+=" ; content_grants_principal_type_check validated CHECK ((principal_type = ANY (ARRAY['user'::text, 'group'::text, 'everyone'::text])))"
GRANTS_TABLE+=" ; content_grants_report_id_fkey validated FOREIGN KEY (report_id) REFERENCES public.reports(id) ON DELETE CASCADE"
GRANTS_TABLE+=";content_grants_dashboard_id_idx valid btree (dashboard_id) ; content_grants_folder_id_idx valid btree (folder_id)"
GRANTS_TABLE+=" ; content_grants_object_principal_key valid unique btree (folder_id, report_id, dashboard_id, principal_type, principal) NULLS NOT DISTINCT"
GRANTS_TABLE+=" ; content_grants_pkey valid unique btree (id) ; content_grants_principal_idx valid btree (principal_type, principal)"
GRANTS_TABLE+=" ; content_grants_report_id_idx valid btree (report_id)"
GRANTS_TABLE+=";owner_sub text null"
GR_C1="content_grants is the migration's: owned by bi_app, with exactly the columns, defaults, keys, checks and indexes of migration 0009, its three references validated and ON DELETE CASCADE; and dashboards has owner_sub (nullable)"
# grants_readout: one line "grants|<owner;columns;constraints;indexes;dashboards.owner_sub>" from bi_app's catalogue, or nothing on
# failure. As audit_log_readout: a search path of pg_catalog only, and every control character of a value becomes "?".
grants_readout() {
  docker exec -e PGOPTIONS='-c search_path=pg_catalog' "$P-db" psql -X -U cubebi_ops -d bi_app -At -c "with t as (
      select to_regclass('public.content_grants')::oid as g, to_regclass('public.dashboards')::oid as d),
    cols as (select a.attrelid, a.attnum::integer as attnum, a.attname::text as col, a.attname::text || ' ' ||
        format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else ' null' end ||
        coalesce(' default ' || pg_get_expr(ad.adbin, ad.adrelid), '') as def
      from pg_attribute a left join pg_attrdef ad on ad.adrelid = a.attrelid and ad.adnum = a.attnum
      where a.attnum > 0 and not a.attisdropped)
    select 'grants|' || regexp_replace(concat_ws(';',
        coalesce((select pg_get_userbyid(relowner)::text from pg_class where oid = (select g from t)), 'none'),
        coalesce((select string_agg(def, ',' order by attnum) from cols where attrelid = (select g from t)), 'none'),
        coalesce((select string_agg(conname::text || case when convalidated then ' validated ' else ' not validated ' end ||
            pg_get_constraintdef(oid), ' ; ' order by conname::text collate \"C\") from pg_constraint where conrelid = (select g from t)), 'none'),
        coalesce((select string_agg(ic.relname::text || case when i.indisvalid then ' valid ' else ' not valid ' end ||
            case when i.indisunique then 'unique ' else '' end || regexp_replace(pg_get_indexdef(i.indexrelid), '^.* USING ', ''),
            ' ; ' order by ic.relname::text collate \"C\")
          from pg_index i join pg_class ic on ic.oid = i.indexrelid where i.indrelid = (select g from t)), 'none'),
        coalesce((select def from cols where attrelid = (select d from t) and col = 'owner_sub'), 'none')), '[[:cntrl:]]', '?', 'g')
    where pg_catalog.current_setting('search_path') operator(pg_catalog.=) 'pg_catalog'::pg_catalog.text" 2>/dev/null
}
# grants_check <readout>: the one check on a readout (the self-test passes canned ones).
grants_check() {
  if [ "$(audit_log_keys "$1")" != grants ]; then bad "$GR_C1" "the catalogue could not be read"; return 0; fi
  check "$GR_C1" "$(audit_log_part "$1" grants)" "$GRANTS_TABLE"
}

# host_list <raw CUBEBI_ALLOWED_HOSTS>: the names, one per line, as the proxy and the platform read them (split at
# commas, trimmed, lower-cased, empty entries dropped).
host_list() { printf '%s' "$1" | tr ',' '\n' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' | tr 'A-Z' 'a-z' | grep -v '^$' || true; }
# expect_hosts: 0 if this run must find a list of names (CUBEBI_EXPECT_HOSTS=1, or a prefix other than cubebi).
expect_hosts() { [ "${CUBEBI_EXPECT_HOSTS:-0}" = 1 ] || [ "$P" != cubebi ]; }
# Response headers are kept in memory (curl -D - into a shell variable) and handed to these two on stdin; this
# script writes no file (G2-S3).
# header_problems < response headers: prints what is wrong with the four security headers (each must occur exactly
# once, with its exact value), or nothing. Headers that cannot be read (no status line, or the parser itself failed)
# are a problem too, so the check fails instead of passing on nothing.
HEADER_PY='
import sys
lines = sys.stdin.buffer.read().decode("latin-1").split("\n")
# Only the headers of the last response count (curl -D writes every response, for example after a 100 Continue).
starts = [i for i, l in enumerate(lines) if l.startswith("HTTP/")]
if not starts:
    print("no response headers were read")
    sys.exit(0)
got = {}
for l in lines[starts[-1] + 1:]:
    l = l.rstrip("\r")
    if not l:
        break
    if ":" in l:
        k, v = l.split(":", 1)
        got.setdefault(k.strip().lower(), []).append(v.strip())
out = []
for spec in sys.argv[1:]:
    name, want = spec.split("|", 1)
    vals = got.get(name.lower(), [])
    if len(vals) != 1:
        out.append("%s occurs %d times" % (name, len(vals)))
    elif vals[0] != want:
        out.append("%s is %r" % (name, vals[0]))
print("; ".join(out) if out else "OK")
'
header_problems() {
  local out
  out="$(python3 -I -c "$HEADER_PY" "${SECURITY_HEADERS[@]}" 2>/dev/null)" || out=""
  case "$out" in
    OK) ;;
    "") echo "the response headers could not be read" ;;
    *) printf '%s\n' "$out" ;;
  esac
}
# header_value <name> < response headers: the value of one header (the last response's), or nothing.
header_value() { tr -d '\r' | awk -v n="$(printf '%s' "$1" | tr 'A-Z' 'a-z')" '
  /^HTTP\// { v = "" } { split($0, a, ":"); if (tolower(a[1]) == n) { sub(/^[^:]*:[ \t]*/, ""); v = $0 } } END { print v }'; }

# ---- Where the stack's internal token may be sent (G2-S2) ---------------------------------------------------------
# token_target_refusal: prints nothing when the token may be sent to CUBEBI_URL, otherwise why not. It may only when
# the URL is plain http:// to 127.0.0.1 (not localhost) and its port is exactly the one <prefix>-proxy publishes (a
# single binding, 127.0.0.1:<port>). So a forgotten CUBEBI_PREFIX, a mistyped port or another host never receives
# the token of the stack being checked.
token_target_refusal() {
  local published
  case "$B" in http://*) ;; *) echo "CUBEBI_URL is not a plain http:// address"; return ;; esac
  # Only 127.0.0.1: localhost may resolve to ::1, where the proxy does not listen and another user's process could
  # (G1 review of package 0, S1).
  case "$B_HOST" in 127.0.0.1) ;; *) echo "the host of CUBEBI_URL ($B_HOST) is not 127.0.0.1"; return ;; esac
  [[ "$B_PORT" =~ ^[0-9]+$ ]] || { echo "CUBEBI_URL names no port"; return; }
  published="$(docker port "$P-proxy" 8080/tcp 2>/dev/null | paste -sd' ' -)"
  [ "$published" = "127.0.0.1:$B_PORT" ] ||
    echo "$P-proxy publishes '${published:-nothing readable}', not 127.0.0.1:$B_PORT, the port of CUBEBI_URL"
}
# read_token: sets TOKEN_VALUE to the stack's internal token, read inside <prefix>-platform into this variable (never
# a file or a command line), or to nothing when it cannot be read or is not one printable word.
read_token() {
  TOKEN_VALUE="$(docker exec "$P-platform" printenv CUBEBI_INTERNAL_TOKEN 2>/dev/null)" || TOKEN_VALUE=""
  [[ "$TOKEN_VALUE" =~ ^[[:graph:]]+$ ]] || TOKEN_VALUE=""
}
# internal_codes <path>: "<status without a token>/<status with the stack's token>", the path sent as is. The header
# carrying the token reaches curl on a pipe from printf (a shell builtin), read with -H @-.
internal_codes() {
  local without with
  without=$(code --path-as-is -X POST -H 'Content-Type: application/json' -d '{"records":[]}' "$B$1")
  if [ -n "$TOKEN_VALUE" ]; then
    with=$(printf 'X-Cubebi-Internal: %s\n' "$TOKEN_VALUE" |
      code --path-as-is -X POST -H 'Content-Type: application/json' -H @- -d '{"records":[]}' "$B$1")
  else
    with="no-token-read"
  fi
  echo "$without/$with"
}
INTERNAL_SPELLINGS="/Internal/Query-Log /%69nternal/query-log /internal%2Fquery-log /%2Finternal/query-log
  /./internal/query-log ///internal//query-log /api/../internal/query-log /api/%2e%2e/internal/query-log
  /cubejs-api/..%2Finternal/query-log /api/x/../../internal/query-log /api/..;/internal/query-log
  /api/..%5Cinternal/query-log /internal./query-log /internal;x/query-log /internal/query-log;x /internal/query-log/
  /internal/query-log. /internal/query-log/../../api/health"
# internal_token_checks: the four checks of /internal/... through the proxy, with the stack's own token and without
# one: 404 from the proxy and never forwarded. Were a spelling forwarded, the platform would answer 204 with the token
# and 403 without it. When token_target_refusal objects, all four fail and nothing is read or sent.
internal_token_checks() {
  local why path got wrong n spell_name="other spellings of /internal/query-log are 404 too, with and without the token"
  TOKEN_VALUE=""
  why="$(token_target_refusal)"
  if [ -n "$why" ]; then
    for path in /internal/query-log /INTERNAL/query-log //internal/query-log; do
      bad "$path through the proxy is 404, without a token and with the valid one" "$why; no token was read and nothing was sent"
    done
    bad "the $spell_name" "$why; no token was read and nothing was sent"
    return
  fi
  read_token
  for path in /internal/query-log /INTERNAL/query-log //internal/query-log; do
    check "$path through the proxy is 404, without a token and with the valid one" "$(internal_codes "$path")" 404/404
  done
  wrong=""; n=0
  for path in $INTERNAL_SPELLINGS; do
    n=$((n + 1)); got=$(internal_codes "$path"); [ "$got" = 404/404 ] || wrong="$wrong $path=$got"
  done
  if [ -z "$wrong" ]; then ok "$n $spell_name"; else bad "$n $spell_name" "got:$wrong"; fi
  TOKEN_VALUE=""
}

# ---- Deployed configuration (ADR 0024, task 1.2.5) ---------------------------------------------------------------
# stack_containers: every container of the stack under test, one per line: the long-running ones, the one-shot
# migrate container, and every container labelled with the Compose project of <prefix>-db.
stack_containers() {
  local proj
  proj="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$P-db" 2>/dev/null)" || proj=""
  { printf '%s\n' $CONTAINERS "$MIGRATE" $KC_ONE_SHOTS
    [ -z "$proj" ] || docker ps -a --filter "label=com.docker.compose.project=$proj" --format '{{.Names}}' 2>/dev/null
  } | grep -v '^$' | LC_ALL=C sort -u
}
# mount_problems <folder of <prefix>-db>: reads "<container> TAB <type> TAB <volume name> TAB <source> TAB
# <destination> TAB <rw>" lines on stdin and prints one line per bind mount other than <prefix>-db's <folder>/db/init at
# /docker-entrypoint-initdb.d, and one per volume whose name does not start with <prefix>- (an anonymous volume, which
# Docker names with 64 hex characters, or another project's; G1 review of package 1 of the 1.2 plan, B1).
mount_problems() {
  awk -F'\t' -v db="$P-db" -v init="$1/db/init" -v pfx="$P-" -v agents="$1/agents" '
    $1 == pfx "agent-1" && $2 == "bind" && $4 == agents && $5 == "/app/agents" && $6 == "false" { next }
    $2 == "bind" && !($1 == db && $4 == init && $5 == "/docker-entrypoint-initdb.d") { print $1 " mounts " $4 " at " $5 }
    $2 == "volume" && index($3, pfx) != 1 { print $1 " mounts the volume " ($3 == "" ? "(no name)" : $3) " at " $5 ", not named " pfx "…" }'
}
# image_problems: reads "<container> TAB <image name> TAB <image id it runs> TAB <image id the name has now, or ->"
# lines on stdin. For every container started from a cubebi-…:local image whose id is not the one the tag names now
# it prints a line; it ends with "checked <n>", the number of such containers.
image_problems() {
  awk -F'\t' '
    $2 ~ /^cubebi-[a-z0-9-]*:local$/ {
      n++
      if ($3 != $4) print $1 " runs " substr($3, 8, 12) ", but " $2 " is " ($4 == "-" || $4 == "" ? "missing" : "now " substr($4, 8, 12))
    }
    END { print "checked " n + 0 }'
}
# The files of cube.js and the model, as "<sha256>  <path>" lines sorted by path (paths relative to the configuration
# folder: cube.js, model/...). In the tree this script runs from, and inside a running Cube container.
# Anything that is not a folder is listed: a regular file with its SHA-256, anything else (a symbolic link, a device)
# as a line the comparison refuses (G1 review of package 0, S2).
CUBE_FILES='find cube.js model ! -type d \( -type f -exec sha256sum {} + -o -printf "not-a-regular-file  %p\n" \)'
tree_files() { (cd cube 2>/dev/null && sh -c "$CUBE_FILES" 2>/dev/null) | LC_ALL=C sort -k2; }
container_files() { docker exec -w /cube/conf "$1" sh -c "$CUBE_FILES" 2>/dev/null | LC_ALL=C sort -k2; }
# tree_diff <files in the container> <files in the tree>: prints "same", or what differs, in both directions (a file
# missing from the container, a file only in the container, a file whose SHA-256 differs). Prints "could not compare:
# ..." when a list holds a line it cannot read (sha256sum marks a name holding a backslash or a line end with a leading
# backslash) or something that is not a regular file; prints nothing if a list is empty or the program failed.
TREE_DIFF_PY='
import sys
HEX = set("0123456789abcdef")
problems = []
def files(text, where):
    out = {}
    for line in text.splitlines():
        h, sep, path = line.partition("  ")
        if sep and h == "not-a-regular-file":
            problems.append("%s in the %s is not a regular file" % (path, where))
        elif sep and len(h) == 64 and set(h) <= HEX and path:
            out[path] = h
        else:
            problems.append("a line of the %s list could not be read" % where)
    return out
have, want = files(sys.argv[1], "container"), files(sys.argv[2], "tree")
if problems:
    print("could not compare: " + "; ".join(sorted(set(problems))))
    sys.exit(0)
if not have or not want:
    sys.exit(1)
out = []
for p in sorted(set(have) | set(want)):
    if p not in have:
        out.append(p + " is missing from the container")
    elif p not in want:
        out.append(p + " is in the container but not in the tree")
    elif have[p] != want[p]:
        out.append(p + " differs (SHA-256)")
print("; ".join(out) if out else "same")
'
tree_diff() { python3 -I -c "$TREE_DIFF_PY" "$1" "$2" 2>/dev/null || true; }
expect_tree() { [ "${CUBEBI_EXPECT_TREE:-0}" = 1 ]; }
D1="no container of the stack mounts a host folder, except $P-db's db/init and the agent's read-only agents folder, or a volume not named $P-…"
D2="$P-cube and $P-cube-refresh run the image $P-cube:local"
D3="every container started from a cubebi-…:local image runs the image id its tag names now"
# deployed_config_checks: the five checks of the deployed configuration.
deployed_config_checks() {
  local c rows="" unreadable="" m problems dir want have tree d n
  dir="$(db_dir)"
  for c in $(stack_containers); do
    m="$(docker inspect -f '{{range .Mounts}}{{.Type}}{{"\t"}}{{.Name}}{{"\t"}}{{.Source}}{{"\t"}}{{.Destination}}{{"\t"}}{{.RW}}{{"\n"}}{{end}}' "$c" 2>/dev/null)" ||
      { unreadable="$unreadable $c"; continue; }
    while IFS= read -r line; do [ -z "$line" ] || rows="$rows$c"$'\t'"$line"$'\n'; done < <(printf '%s\n' "$m")
  done
  problems="$(printf '%s' "$rows" | mount_problems "$dir" | paste -sd';' -)"
  if [ -z "$dir" ]; then bad "$D1" "the folder $P-db was started from could not be read"
  elif [ -n "$unreadable" ]; then bad "$D1" "the mounts of$unreadable could not be read"
  elif [ -n "$problems" ]; then bad "$D1" "$problems"
  else ok "$D1"; fi

  check "$D2" "$(docker inspect -f '{{.Config.Image}}' "$P-cube" 2>/dev/null || echo missing) $(docker inspect -f '{{.Config.Image}}' "$P-cube-refresh" 2>/dev/null || echo missing)" \
    "$P-cube:local $P-cube:local"

  rows=""; unreadable=""
  for c in $(stack_containers); do
    m="$(docker inspect -f '{{.Config.Image}}{{"\t"}}{{.Image}}' "$c" 2>/dev/null)" || { unreadable="$unreadable $c"; continue; }
    want="$(docker image inspect -f '{{.Id}}' "${m%%$'\t'*}" 2>/dev/null)" || want="-"
    rows="$rows$c"$'\t'"$m"$'\t'"${want:--}"$'\n'
  done
  problems="$(printf '%s' "$rows" | image_problems)"
  n="$(printf '%s\n' "$problems" | sed -n 's/^checked //p')"
  problems="$(printf '%s\n' "$problems" | grep -v '^checked ' | paste -sd';' -)"
  if [ -n "$unreadable" ]; then bad "$D3" "the image of$unreadable could not be read"
  elif [ "${n:-0}" -eq 0 ]; then bad "$D3" "no container of the stack runs a cubebi-…:local image"
  elif [ -n "$problems" ]; then bad "$D3" "$problems"
  else ok "$D3 ($n containers)"; fi

  tree="$(tree_files)"
  for c in "$P-cube" "$P-cube-refresh"; do tree_check "$c" "$(container_files "$c")" "$tree"; done
}
# tree_check <container> <its files> <the tree's files>: one check, or an information line when the files differ and
# CUBEBI_EXPECT_TREE is not 1. Unreadable files always fail.
tree_check() {
  local m="$1 runs cube.js and the model files of this tree (file list and SHA-256, both ways)" d
  if [ -z "$2" ]; then bad "$m" "the files in $1:/cube/conf could not be read"; return; fi
  if [ -z "$3" ]; then bad "$m" "the files in this tree's cube/ could not be read"; return; fi
  d="$(tree_diff "$2" "$3")"
  case "$d" in
    same) ok "$m ($(printf '%s\n' "$3" | grep -c .) files)" ;;
    "") bad "$m" "the two file lists could not be compared" ;;
    "could not compare:"*) bad "$m" "$d" ;;
    *)
      if expect_tree; then bad "$m" "$d"
      else info "$1 does not run this tree's cube.js and model ($d); with CUBEBI_EXPECT_TREE=1 this is a failure"; fi ;;
  esac
}

# ---- Keycloak behind the proxy (ADR 0022, task 1.2.1) ---------------------------------------------------------------
# The proxy's own answers, compared whole (status and body), so a 404 from Keycloak never passes for the proxy's.
PROXY_404='{"error":"Not found"}'
PROXY_403='{"error":"Host not allowed"}'
# answer <curl arguments...>: "<body> <status>" of one request, the path sent as written (nothing written to a file).
answer() { curl -s --max-time 30 --path-as-is -w ' %{http_code}' "$@" 2>/dev/null; }
# refusals <base URL> <status> <body> <Host header, or - for none (HTTP/1.0), or "" for the URL's own> <paths...>:
# prints " <path>=<status>" for every path whose answer is not exactly that status and body; nothing when all are.
refusals() {
  local base="$1" st="$2" body="$3" host="$4" p out wrong=""; shift 4
  for p in "$@"; do
    case "$host" in
      "") out="$(answer "$base$p")" ;;
      -) out="$(answer --http1.0 -H 'Host:' "$base$p")" ;;
      *) out="$(answer -H "Host: $host" "$base$p")" ;;
    esac
    [ "$out" = "$body $st" ] || wrong="$wrong $p=${out##* }"
  done
  printf '%s' "$wrong"
}
# hostile_paths <realm>: spellings that Caddy's own matcher would clean to an allowed path of the listener whose realm
# is given (cubebi on the sign-in listener, master on the admin listener), or that would reach another path once
# Keycloak decodes them: dot segments, encoded slashes, backslashes and dots, a semicolon, a doubled slash, NUL, and
# the spellings of the second gate P pass (S2) that start outside /auth.
hostile_paths() {
  local r="/auth/realms/$1/login-actions"
  printf '%s\n' "/x/..$r/x" "/.$r/x" "/$r/x" "/x/..%2f${r#/}/x" "/x/..%2F${r#/}/x" \
    "/x/../auth/admin/realms/cubebi/users/..%2f..%2f..%2f..%2frealms/$1/login-actions/x" \
    "$r/..%2f..%2f..%2fadmin/realms" "$r/../../master/protocol/openid-connect/token" "$r/%2e%2e/%2e%2e/cubebi/account" \
    "$r/x;/../../../admin/" "$r/x%3b/../../../admin/" "$r/x\\..\\..\\admin" "$r/x%5c..%5c..%5cadmin" "$r/x%252e%252e/admin" "$r/x%00" \
    "/auth//realms/$1/login-actions/x" "/auth/resources/x/login/../../../admin/master/console/" \
    "/auth/resources/x/login/%2e%2e/%2e%2e/%2e%2e/admin/" "/AUTH/realms/$1/login-actions/x/../../../../auth/admin/"
}
# The paths outside the sign-in allow-list that must be the proxy's 404 on 18450 (step 13 of package 1; the message
# bundles of a realm, resources/<realm>/<type>/<locale>, since the G1 review of package 1, S2), and the paths outside
# the console's allow-list that must be its 404 on 18456.
SIGNIN_REFUSED="/auth /auth/ /auth/admin/ /auth/admin/realms /auth/admin/master/console/
  /auth/realms/master/protocol/openid-connect/auth /auth/realms/master/login-actions/authenticate
  /auth/.well-known/openid-configuration /auth/realms/cubebi/.well-known/openid-configuration
  /auth/realms/master/.well-known/openid-configuration /auth/realms/cubebi/account /auth/realms/cubebi/account/
  /auth/realms/cubebi/protocol/openid-connect/token /auth/realms/cubebi/protocol/openid-connect/certs
  /auth/realms/cubebi/protocol/openid-connect/userinfo /auth/realms/cubebi/protocol/openid-connect/auth/x
  /auth/resources/x/admin/keycloak.v2/main.js /auth/health/ready /auth/metrics
  /auth/resources/master/login/en /auth/resources/master/common/en /auth/resources/cubebi/login/en"
CONSOLE_REFUSED="/ /index.html /api/health /api/reports /internal/query-log /cubejs-api/v1/meta /auth /auth/
  /auth/admin /auth/realms/cubebi/protocol/openid-connect/auth /auth/realms/cubebi/login-actions/authenticate
  /auth/realms/master/.well-known/openid-configuration /auth/realms/master/account /auth/realms/master/
  /auth/health/ready"
# The values a response under /auth must have, per header (step 10 of package 1, ADR 0021's amendment): Keycloak's own
# Content-Security-Policy, X-Frame-Options and Referrer-Policy where it sent one, otherwise these; always nosniff; never
# Strict-Transport-Security.
KC_DEFAULT_CSP="frame-ancestors 'self'; object-src 'none'; base-uri 'self'"
# header_rules <proxy's response headers> <Keycloak's own response headers for the same request>: prints "OK" or what
# is wrong. Headers that cannot be read (no status line) are a problem, never a pass.
HEADER_RULES_PY='
import sys
def parse(text):
    lines = text.replace("\r", "").split("\n")
    starts = [i for i, l in enumerate(lines) if l.startswith("HTTP/")]
    if not starts:
        return None
    got = {}
    for l in lines[starts[-1] + 1:]:
        if not l:
            break
        if ":" in l:
            k, v = l.split(":", 1)
            got.setdefault(k.strip().lower(), []).append(v.strip())
    return got
proxy, kc = parse(sys.argv[1]), parse(sys.argv[2])
if proxy is None or kc is None:
    print("the response headers could not be read (%s)" % ("proxy" if proxy is None else "Keycloak")); sys.exit(0)
out = []
for name, default in (("Content-Security-Policy", sys.argv[3]), ("X-Frame-Options", "SAMEORIGIN"),
                      ("Referrer-Policy", "same-origin"), ("X-Content-Type-Options", "nosniff")):
    k = kc.get(name.lower(), [])
    want = k[0] if (len(k) == 1 and name != "X-Content-Type-Options") else default
    vals = proxy.get(name.lower(), [])
    if len(vals) != 1:
        out.append("%s occurs %d times" % (name, len(vals)))
    elif vals[0] != want:
        out.append("%s is %r, wanted %r (%s)" % (name, vals[0], want, "Keycloak sent it" if want != default else "Keycloak sent none"))
if proxy.get("strict-transport-security"):
    out.append("Strict-Transport-Security is present")
print("; ".join(out) if out else "OK")
'
header_rules() { python3 -I -c "$HEADER_RULES_PY" "$1" "$2" "$KC_DEFAULT_CSP" 2>/dev/null || echo "the header rules could not be checked"; }
# kc_direct <path> [header line]: Keycloak's own response (headers and body) to a GET of the path, asked inside its
# container on its own port with bash's /dev/tcp, never through the proxy. The path is handed over in the environment.
kc_direct() {
  KC_PATH="$1" KC_EXTRA="${2:-X-Verify: 1}" docker exec -e KC_PATH -e KC_EXTRA "$P-keycloak" bash -c \
    'exec 3<>/dev/tcp/127.0.0.1/8080 && printf "GET %s HTTP/1.0\r\nHost: keycloak:8080\r\n%s\r\n\r\n" "$KC_PATH" "$KC_EXTRA" >&3 && cat <&3' 2>/dev/null
}
# kc_get <password> <kcadm get arguments...>: a read through kcadm.sh inside the running Keycloak as the administrator
# of master, signed in on the fly (--no-config: no file); the password is passed by name only (-e KC_CLI_PASSWORD).
kc_get() {
  local pw="$1"; shift
  KC_CLI_PASSWORD="$pw" docker exec -e KC_CLI_PASSWORD "$P-keycloak" /opt/keycloak/bin/kcadm.sh get "$@" --no-config \
    --server http://localhost:8080/auth --realm master --user "$KC_ADMIN_USER" </dev/null 2>/dev/null
}
# temp_admins <password>: the number of temporary admins in master (the bootstrap admin by name, and every user Keycloak
# marks is_temporary_admin). Each search is captured with its exit status: when one fails it prints nothing and returns
# 1, so a failed read is never counted as "none" (G1 review of package 1, S4).
temp_admins() {
  local by_name marked
  by_name="$(kc_get "$1" users -r master -q username="$KC_BOOT_USER" -q exact=true --fields username --format csv --noquotes)" || return 1
  marked="$(kc_get "$1" users -r master -q q=is_temporary_admin:true --fields username --format csv --noquotes)" || return 1
  printf '%s\n%s\n' "$by_name" "$marked" | grep -c . || true
}
# secret_values: the values of the env file's secret keys (every key but the two settings), one per line, non-empty.
secret_values() {
  [ -n "$ENV_FILE" ] && [ -r "$ENV_FILE" ] || return 1
  grep -E '^[A-Z][A-Z0-9_]*=' "$ENV_FILE" | grep -vE '^(SEED_ANCHOR_DATE|CUBEBI_ALLOWED_HOSTS)=' | cut -d= -f2- | grep -v '^$'
}
# leak_count <values, one per line> < text: how many lines of the text hold one of the values. The values are handed to
# grep as a pattern file on a pipe (-f /dev/fd/3), never on its command line.
leak_count() { grep -cF -f /dev/fd/3 3< <(printf '%s\n' "$1") || true; }
# LIVE_ADDRESS_PY: reads JSON on stdin and prints the JSON path of every string that names a 1845x address (a host and a
# port of the live range), or nothing; never the value. Exit 1 when the input is not JSON.
LIVE_ADDRESS_PY='
import json, re, sys
pat = re.compile(r"(?<![A-Za-z0-9.-])(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)(?::|%3[Aa])1845[0-9](?![0-9])")
try:
    data = json.load(sys.stdin)
except Exception:
    sys.exit(1)
out = []
def walk(x, path):
    if isinstance(x, dict):
        for k, v in x.items():
            walk(v, path + "." + str(k))
    elif isinstance(x, list):
        for i, v in enumerate(x):
            walk(v, path + "[%d]" % i)
    elif isinstance(x, str) and pat.search(x):
        out.append(path)
walk(data, "")
print(" ".join(out[:10]) + (" and %d more" % (len(out) - 10) if len(out) > 10 else ""))
'

# ---- Realm cubebi against its scripts (ADR 0023, task 1.2.2): the drift check -------------------------------------------
# The expected values are written here, not read from the scripts, so a script that drifted is caught too. Each read is
# a kcadm.sh run inside the running <prefix>-keycloak (kc_get: --no-config, the password by name); a read that failed
# fails its check, never passes it.
# REALM_DRIFT_PY <mode> [argument]: reads JSON documents separated by lines "----" on stdin and prints "OK" or every
# difference found. It never prints a secret: the client secret is compared with VERIFY_CLIENT_SECRET in its own
# environment and only "differs" is said.
#   records  <expected "realm version value" entries, separated by ";">  documents: realm cubebi, realm master
#   realm                         documents: realm cubebi, its identity providers, its groups, its realm roles
#   client   <app public URL>     documents: the clients named bi-platform, the realm roles in bi-platform's scope
#   profile                       documents: the user profile of realm cubebi
#   security                      documents: realm cubebi, the executions of its browser flow
#   clients                       documents: every client of realm cubebi
#   demo                          documents: the users named demo-…, the members of finance, the members of
#                                 all-countries, the users of each of the roles admin, developer, explorer and viewer
#   firstadmin                    documents: realm cubebi, the users named exactly owner (plan 1.3 package 4)
#   sessions                      documents: realm cubebi, the clients named bi-platform, its default client scopes,
#                                 its optional client scopes, its offline-session count (plan 1.3 package 2 step 10)
#   events   <as for records>     documents: realm cubebi (plan 1.7 package 3: its admin and login events settings)
REALM_DRIFT_PY='
import json, os, re, sys
mode = sys.argv[1]
try:
    docs = [json.loads(p) for p in sys.stdin.read().split("\n----\n")]
except Exception:
    print("a read failed or was not JSON, so nothing can be said to match"); sys.exit(0)
bad = []
def want(what, got, exp):
    if got != exp:
        bad.append("%s is %s, wanted %s" % (what, json.dumps(got), json.dumps(exp)))
try:
    if mode == "records":
        exp = sorted(x for x in sys.argv[2].split(";") if x)
        got = []
        for d in docs:
            for k, v in sorted((d.get("attributes") or {}).items()):
                if k.startswith("cubebi_script_"):
                    got.append("%s %s %s" % (d.get("realm"), k[len("cubebi_script_"):], v))
        got.sort()
        for g in got:
            if g not in exp:
                bad.append("recorded but not a script of this tree (or changed): " + g)
        for e in exp:
            if e not in got:
                bad.append("a script of this tree not recorded: " + e)
    elif mode == "realm":
        realm, idps, groups, roles = docs
        want("enabled", realm.get("enabled"), True)
        want("sslRequired", realm.get("sslRequired"), "external")
        want("registrationAllowed", realm.get("registrationAllowed"), False)
        # The sign-in settings 0001_realm.json sets (S1 of the G1 review of package 2): a password reset, a user-name
        # edit, e-mail verification or "remember me" switched on in the console fails the check.
        for k, v in (("resetPasswordAllowed", False), ("editUsernameAllowed", False), ("verifyEmail", False),
                     ("rememberMe", False), ("registrationEmailAsUsername", False), ("loginWithEmailAllowed", True),
                     ("duplicateEmailsAllowed", False)):
            want(k, realm.get(k), v)
        want("identity providers", [i.get("alias") for i in idps], [])
        for path in ("/finance", "/all-countries"):
            if path not in [g.get("path") for g in groups]:
                bad.append("group %s is missing" % path)
        missing = sorted({"admin", "developer", "explorer", "viewer"} - {r.get("name") for r in roles})
        if missing:
            bad.append("realm roles missing: " + ", ".join(missing))
    elif mode == "client":
        app = sys.argv[2]
        clients, scope = docs
        if len(clients) != 1:
            bad.append("%d clients named bi-platform, wanted 1" % len(clients))
        else:
            c = clients[0]; a = c.get("attributes") or {}
            for k, v in (("enabled", True), ("publicClient", False), ("bearerOnly", False),
                         ("clientAuthenticatorType", "client-secret"), ("standardFlowEnabled", True),
                         ("implicitFlowEnabled", False), ("directAccessGrantsEnabled", False),
                         ("serviceAccountsEnabled", False), ("fullScopeAllowed", False)):
                want(k, c.get(k), v)
            want("authorizationServicesEnabled", bool(c.get("authorizationServicesEnabled")), False)
            want("PKCE method", a.get("pkce.code.challenge.method"), "S256")
            for k in ("oauth2.device.authorization.grant.enabled", "oidc.ciba.grant.enabled", "standard.token.exchange.enabled"):
                if a.get(k) == "true":
                    bad.append("%s is true" % k)
            want("redirectUris", c.get("redirectUris"), [app + "/api/auth/callback"])
            want("post-logout redirect", a.get("post.logout.redirect.uris"), app + "/")
            want("webOrigins", c.get("webOrigins") or [], [])
            if c.get("secret") != os.environ.get("VERIFY_CLIENT_SECRET") or not os.environ.get("VERIFY_CLIENT_SECRET"):
                bad.append("the client secret differs from KEYCLOAK_PLATFORM_CLIENT_SECRET")
            common = {"id.token.claim": "true", "userinfo.token.claim": "true", "access.token.claim": "false"}
            expected = {
                "groups": ("oidc-group-membership-mapper", dict(common, **{"claim.name": "groups", "full.path": "false"})),
                "country": ("oidc-usermodel-attribute-mapper", dict(common, **{"claim.name": "country", "user.attribute": "country", "multivalued": "false"})),
                "roles": ("oidc-usermodel-realm-role-mapper", dict(common, **{"claim.name": "roles", "multivalued": "true"})),
            }
            mappers = {m.get("name"): m for m in c.get("protocolMappers") or []}
            want("mappers", sorted(mappers), sorted(expected))
            for name, (typ, conf) in expected.items():
                m = mappers.get(name)
                if not m:
                    continue
                want("mapper %s type" % name, m.get("protocolMapper"), typ)
                for k, v in conf.items():
                    want("mapper %s %s" % (name, k), (m.get("config") or {}).get(k), v)
        want("roles in the scope of bi-platform", sorted(r.get("name") for r in scope), ["admin", "developer", "explorer", "viewer"])
    elif mode == "profile":
        prof = docs[0]
        attrs = {x.get("name"): x for x in prof.get("attributes") or []}
        c = attrs.get("country")
        if not c:
            bad.append("the user profile has no attribute country")
        else:
            perms = c.get("permissions") or {}
            want("country edit permission", perms.get("edit"), ["admin"])
            if not set(perms.get("view") or []) <= {"admin", "user"}:
                bad.append("country view permission is %s" % json.dumps(perms.get("view")))
            want("country multivalued", bool(c.get("multivalued")), False)
        if prof.get("unmanagedAttributePolicy"):
            bad.append("unmanagedAttributePolicy is %s, wanted none (unmanaged attributes off)" % prof.get("unmanagedAttributePolicy"))
    elif mode == "security":
        # The values of 0003_security.sh (ADR 0023, "Security settings").
        realm, flow = docs
        want("passwordPolicy", realm.get("passwordPolicy"),
             "length(12) and maxLength(128) and notUsername(undefined) and notEmail(undefined) and passwordHistory(3)")
        for k, v in (("bruteForceProtected", True), ("bruteForceStrategy", "MULTIPLE"), ("failureFactor", 5),
                     ("waitIncrementSeconds", 60), ("maxFailureWaitSeconds", 900), ("maxDeltaTimeSeconds", 43200),
                     ("quickLoginCheckMilliSeconds", 1000), ("minimumQuickLoginWaitSeconds", 60),
                     ("permanentLockout", True), ("maxTemporaryLockouts", 15), ("otpPolicyType", "totp"),
                     ("otpPolicyAlgorithm", "HmacSHA1"), ("otpPolicyDigits", 6), ("otpPolicyPeriod", 30),
                     ("otpPolicyLookAheadWindow", 1), ("otpPolicyCodeReusable", False), ("browserFlow", "browser")):
            want(k, realm.get(k), v)
        # The browser flow: the subflow "Browser - Conditional 2FA" (CONDITIONAL, level 1) and its steps (level 2):
        # the condition "user configured", the OTP form enabled, WebAuthn disabled.
        names = [(e.get("level"), e.get("displayName")) for e in flow]
        if (1, "Browser - Conditional 2FA") not in names:
            bad.append("the browser flow has no subflow Browser - Conditional 2FA")
        else:
            i = names.index((1, "Browser - Conditional 2FA"))
            want("requirement of Browser - Conditional 2FA", flow[i].get("requirement"), "CONDITIONAL")
            steps = {}
            for e in flow[i + 1:]:
                if (e.get("level") or 0) < 2:
                    break
                if e.get("level") == 2:
                    steps[e.get("providerId")] = e.get("requirement")
            want("condition user configured", steps.get("conditional-user-configured"), "REQUIRED")
            if steps.get("auth-otp-form") not in ("ALTERNATIVE", "REQUIRED"):
                bad.append("the OTP form is %s, wanted ALTERNATIVE or REQUIRED" % json.dumps(steps.get("auth-otp-form")))
            want("WebAuthn authenticator", steps.get("webauthn-authenticator"), "DISABLED")
    elif mode == "clients":
        # The built-in clients Keycloak 26.8.2 gives a realm, and bi-platform; no client allows a direct access grant (G1
        # review of package 2, S4).
        clients = docs[0]
        want("client ids", sorted(c.get("clientId") for c in clients),
             ["account", "account-console", "admin-cli", "bi-directory", "bi-platform", "broker", "realm-management", "security-admin-console"])
        grants = sorted(c.get("clientId") for c in clients if c.get("directAccessGrantsEnabled") is not False)
        if grants:
            bad.append("direct access grant allowed (or unreadable) for: " + ", ".join(str(g) for g in grants))
    elif mode == "sessions":
        # Plan 1.3 package 2 step 10: the sign-in session settings pinned exactly (D-1.3-c), refresh-token revocation
        # off (the default of Keycloak; G1 note 7), no session override on bi-platform, and no offline tokens (D-1.3-l,
        # realm script 0004): its client scopes as the spike found them without offline_access, and no offline session.
        realm, clients, defaults, optional, offline = docs
        want("ssoSessionIdleTimeout", realm.get("ssoSessionIdleTimeout"), 1800)
        want("ssoSessionMaxLifespan", realm.get("ssoSessionMaxLifespan"), 36000)
        want("rememberMe", realm.get("rememberMe"), False)
        want("revokeRefreshToken", realm.get("revokeRefreshToken"), False)
        if len(clients) != 1:
            bad.append("%d clients named bi-platform, wanted 1" % len(clients))
        else:
            a = clients[0].get("attributes") or {}
            over = sorted(k for k in a if "session" in k and a[k] not in ("", None))
            want("session settings on bi-platform", over, [])
        want("default client scopes of bi-platform", sorted(x.get("name") for x in defaults),
             ["acr", "basic", "email", "profile", "roles", "web-origins"])
        want("optional client scopes of bi-platform", sorted(x.get("name") for x in optional),
             ["address", "microprofile-jwt", "organization", "phone"])
        want("offline sessions of bi-platform", offline.get("count") if isinstance(offline, dict) else offline, 0)
    elif mode == "firstadmin":
        realm, users = docs
        marker = (realm.get("attributes") or {}).get("cubebi_first_admin")
        if not isinstance(marker, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z [0-9a-f-]{36}", marker):
            bad.append("cubebi_first_admin is missing or unreadable (wanted creation time and user id)")
        if len(users) > 1:
            bad.append("%d users named exactly owner, wanted at most one" % len(users))
    elif mode == "demo":
        # The demo users of scripts/seed-users.sh: name -> (country, in finance, role); demo-admin alone is in
        # all-countries (plan 1.4 package 2).
        if len(docs) != 7:
            raise ValueError("documents")
        users, finance, everywhere = docs[0], docs[1], docs[2]
        roles = dict(zip(("admin", "developer", "explorer", "viewer"), docs[3:7]))
        uae = "United Arab Emirates"
        exp = {"demo-ae": (uae, False, "viewer"), "demo-sa": ("Saudi Arabia", False, "viewer"),
               "demo-qa": ("Qatar", False, "viewer"), "demo-kw": ("Kuwait", False, "viewer"),
               "demo-om": ("Oman", False, "viewer"), "demo-bh": ("Bahrain", False, "viewer"),
               "demo-eg": ("Egypt", False, "viewer"), "demo-jo": ("Jordan", False, "viewer"),
               "demo-gb": ("United Kingdom", False, "viewer"), "demo-de": ("Germany", False, "viewer"),
               "demo-fr": ("France", False, "viewer"), "demo-us": ("United States", False, "viewer"),
               "demo-finance": (uae, True, "viewer"), "demo-admin": (uae, False, "admin"),
               "demo-developer": (uae, False, "developer"), "demo-explorer": (uae, False, "explorer"),
               "demo-viewer": (uae, False, "viewer")}
        by = {u.get("username"): u for u in users}
        fin = {m.get("username") for m in finance}
        allc = {m.get("username") for m in everywhere}
        has = {r: {m.get("username") for m in us} for r, us in roles.items()}
        for name, (country, in_fin, role) in sorted(exp.items()):
            u = by.get(name)
            if not u:
                bad.append(name + " is missing"); continue
            if u.get("enabled") is not True:
                bad.append(name + " is disabled")
            want(name + " country", (u.get("attributes") or {}).get("country"), [country])
            if (name in fin) != in_fin:
                bad.append("%s is %s group finance" % (name, "in" if name in fin else "not in"))
            if (name in allc) != (name == "demo-admin"):
                bad.append("%s is %s group all-countries" % (name, "in" if name in allc else "not in"))
            want(name + " roles", sorted(r for r in has if name in has[r]), [role])
    elif mode == "events":
        # Plan 1.7 package 3 (realm script 0006, ADR 0032, D-1.7-g and D-1.7-h): admin events on, their details
        # (representations) off, no admin events expiration, login events off. Fail closed: a switch that is missing or
        # not a boolean fails by name. The expiration is the realm attribute adminEventsExpiration (the key the admin
        # console of Keycloak 26.8.2 writes and its clean-up reads; spike question 1): it, and any other attribute or
        # top-level field whose name holds both "admin" and "expir" in any case, must be absent. The attributes map
        # must hold one of the records of this tree (sys.argv[2], as for records), the proof that it was read.
        realm = docs[0]
        exp = {}
        for x in (sys.argv[2] if len(sys.argv) > 2 else "").split(";"):
            parts = x.split(" ", 2)
            if len(parts) == 3 and parts[0] == "cubebi":
                exp["cubebi_script_" + parts[1]] = parts[2]
        for k, v, on, off in (("adminEventsEnabled", True, None, "admin events off"),
                              ("adminEventsDetailsEnabled", False, "admin events details (representations) on", None),
                              ("eventsEnabled", False, "login events on", None)):
            got = realm.get(k)
            if not isinstance(got, bool):
                bad.append("%s is missing or not true or false" % k)
            elif got != v:
                bad.append(on if got else off)
        attrs = realm.get("attributes")
        if not isinstance(attrs, dict):
            bad.append("the realm attributes were not read, so the admin events expiration was not checked")
        else:
            if not exp or not any(attrs.get(k) == v for k, v in exp.items()):
                bad.append("the realm attributes hold no record of the realm scripts of this tree, so the admin events expiration was not checked")
            names = sorted(k for k in attrs if "admin" in k.lower() and "expir" in k.lower())
            if names:
                bad.append("an admin events expiration is set (attribute %s)" % ", ".join(json.dumps(k) for k in names))
        tops = sorted(k for k in realm if "admin" in k.lower() and "expir" in k.lower())
        if tops:
            bad.append("an admin events expiration may be set (field %s)" % ", ".join(json.dumps(k) for k in tops))
    else:
        bad.append("unknown mode " + mode)
except Exception as e:
    bad.append("the documents were not what was expected (%s)" % type(e).__name__)
print("; ".join(bad) if bad else "OK")
'
realm_drift() { python3 -I -c "$REALM_DRIFT_PY" "$@" 2>/dev/null || echo "the comparison could not run"; }
# tree_records: the records this tree's realm scripts (keycloak/realm/NNNN_*.json|sh) must have left, as REALM_DRIFT_PY
# records expects them ("realm version sha256:<hex> file;..."); the realm comes from each script's header, as the driver
# reads it. Prints nothing and returns 1 when a script's header cannot be read.
tree_records() {
  local f n realm out=""
  for f in keycloak/realm/[0-9][0-9][0-9][0-9]_*; do
    [ -f "$f" ] || continue
    n="${f##*/}"
    case "$n" in
      *.json) realm="$(sed -n '2s/^[[:space:]]*"realm"[[:space:]]*:[[:space:]]*"\([a-z][a-z0-9-]*\)"[[:space:]]*,[[:space:]]*$/\1/p' "$f")" ;;
      *.sh) realm="$(sed -n '1s/^# realm: \([a-z][a-z0-9-]*\)$/\1/p' "$f")" ;;
      *) return 1 ;;
    esac
    [ -n "$realm" ] || return 1
    out="$out$realm ${n:0:4} sha256:$(sha256sum <"$f" | cut -c1-64) $n;"
  done
  printf '%s' "$out"
}
# joined <command>...: the outputs of the reads, separated by lines "----"; returns 1 as soon as one read fails.
joined() {
  local first=1 out cmd
  for cmd in "$@"; do
    out="$(eval "$cmd")" || return 1
    [ "$first" = 1 ] || printf '\n----\n'
    printf '%s' "$out"; first=0
  done
}
# drift_check <label> <mode> <argument> <read command>...: runs the reads (joined); a read that fails fails the check
# without comparing anything; otherwise REALM_DRIFT_PY must say OK.
drift_check() {
  local label="$1" mode="$2" arg="$3" docs got; shift 3
  if ! docs="$(joined "$@")"; then bad "$label" "a read through kcadm.sh in $P-keycloak failed, so nothing was compared"; return; fi
  got="$(printf '%s' "$docs" | realm_drift "$mode" ${arg:+"$arg"})"
  if [ "$got" = OK ]; then ok "$label"; else bad "$label" "$got"; fi
}
# The deploy guarantees only a readable marker and at most one exact owner. Disabled, deleted and password-pending are
# information, never failures. The marker's id lets the information follow an account whose name was changed.
first_admin_check() {
  local pw="$1" label="$2" realm users got id account rc summary
  realm="$(kc_get "$pw" realms/cubebi)" || { bad "$label" "realm cubebi could not be read"; return; }
  users="$(kc_get "$pw" users -r cubebi -q username=owner -q exact=true)" || { bad "$label" "the exact owner search failed"; return; }
  got="$(printf '%s\n----\n%s' "$realm" "$users" | realm_drift firstadmin)"
  [ "$got" = OK ] || { bad "$label" "$got"; return; }
  id="$(printf '%s' "$realm" | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["attributes"]["cubebi_first_admin"].split()[-1])' 2>/dev/null)"
  [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { bad "$label" "the marker's user id could not be read"; return; }
  rc=0
  account="$(KC_CLI_PASSWORD="$pw" docker exec -e KC_CLI_PASSWORD "$P-keycloak" /opt/keycloak/bin/kcadm.sh get "users/$id" -r cubebi \
    --no-config --server http://localhost:8080/auth --realm master --user "$KC_ADMIN_USER" </dev/null 2>&1)" || rc=$?
  if [ "$rc" -ne 0 ]; then
    # Only kcadm's own not-found line for exactly this account means "missing" (G2 pass 3 of epic 1.3, note): any other
    # failure, whatever its text holds, is a failed read.
    if printf '%s\n' "$account" | grep -qxF "Resource not found for url: http://localhost:8080/auth/admin/realms/cubebi/users/$id"; then
      ok "$label"; info "first administrator: the marker's account is missing; the driver will not re-create it"
    else
      bad "$label" "the marker's account could not be read"
    fi
    return
  fi
  summary="$(printf '%s' "$account" | sed -n '/^{/,$p' | python3 -I -c '
import json,sys
u=json.load(sys.stdin)
if not u.get("enabled"): print("disabled; enable it in the master administrator console if this was a lockout")
elif "UPDATE_PASSWORD" in (u.get("requiredActions") or []): print("enabled; the first password has not yet been changed (UPDATE_PASSWORD pending)")
else: print("enabled; no first-password change is pending")' 2>/dev/null)" || { bad "$label" "the marker's account was not readable JSON"; return; }
  ok "$label"
  info "first administrator: $summary"
}
# all_countries_gid <password>: the id of realm cubebi's top-level group /all-countries (realm script 0005, plan 1.4
# package 2), or nothing; returns 1 when the read failed.
all_countries_gid() {
  local out
  out="$(kc_get "$1" groups -r cubebi -q search=all-countries -q exact=true --fields id,path --format csv --noquotes)" || return 1
  printf '%s\n' "$out" | awk -F, '$2 == "/all-countries" { print $1 }'
}
# first_admin_group_check <password> <label>: the account the marker cubebi_first_admin names is a member of the group
# all-countries (plan 1.4 package 2, ADR 0030: the first administrator sees every row through that group, made by 0005
# on an existing realm and by the driver's step 6 on a fresh one). An account that no longer exists (kcadm's own
# not-found line for exactly it) passes with an information line, as in first_admin_check; any failed read fails.
first_admin_group_check() {
  local pw="$1" label="$2" realm id gid account groups rc=0
  realm="$(kc_get "$pw" realms/cubebi)" || { bad "$label" "realm cubebi could not be read"; return; }
  id="$(printf '%s' "$realm" | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["attributes"]["cubebi_first_admin"].split()[-1])' 2>/dev/null)"
  [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { bad "$label" "the marker's user id could not be read"; return; }
  gid="$(all_countries_gid "$pw")" || { bad "$label" "the groups of realm cubebi could not be read"; return; }
  [[ "$gid" =~ ^[0-9a-f-]{36}$ ]] || { bad "$label" "realm cubebi has no single group /all-countries"; return; }
  account="$(KC_CLI_PASSWORD="$pw" docker exec -e KC_CLI_PASSWORD "$P-keycloak" /opt/keycloak/bin/kcadm.sh get "users/$id" -r cubebi \
    --fields id --format csv --noquotes --no-config --server http://localhost:8080/auth --realm master --user "$KC_ADMIN_USER" </dev/null 2>&1)" || rc=$?
  if [ "$rc" -ne 0 ]; then
    if printf '%s\n' "$account" | grep -qxF "Resource not found for url: http://localhost:8080/auth/admin/realms/cubebi/users/$id"; then
      ok "$label"; info "first administrator: the marker's account is missing, so it is in no group"
    else
      bad "$label" "the marker's account could not be read"
    fi
    return
  fi
  groups="$(kc_get "$pw" "users/$id/groups" -r cubebi --fields id --format csv --noquotes)" ||
    { bad "$label" "the groups of the marker's account could not be read"; return; }
  if printf '%s\n' "$groups" | grep -qxF -- "$gid"; then ok "$label"; else bad "$label" "the marker's account is not in all-countries"; fi
}
# kc_raw <password> <kcadm get arguments...>: as kc_get, but kcadm's own error line comes back on stdout too (stderr
# joined), and its exit status is kept, so that a caller can tell kcadm's not-found line from any other failure.
kc_raw() {
  local pw="$1"; shift
  KC_CLI_PASSWORD="$pw" docker exec -e KC_CLI_PASSWORD "$P-keycloak" /opt/keycloak/bin/kcadm.sh get "$@" --no-config \
    --server http://localhost:8080/auth --realm master --user "$KC_ADMIN_USER" </dev/null 2>&1
}
# FIRST_ADMIN_ROLE_PY: reads the effective realm roles of an account (a JSON list, after kcadm's sign-in line) on stdin
# and prints "yes" when one of them is named exactly admin, "no" when none is, "unreadable" for anything else.
FIRST_ADMIN_ROLE_PY='
import json, sys
try:
    roles = json.loads(sys.stdin.read())
    if not isinstance(roles, list) or not all(isinstance(r, dict) for r in roles):
        raise ValueError
    print("yes" if any(r.get("name") == "admin" for r in roles) else "no")
except Exception:
    print("unreadable")
'
# first_admin_role_check <password> <label>: the account the marker cubebi_first_admin names holds the realm role admin
# (plan 1.5 package 1, ADR 0031): its effective realm roles (users/<id>/role-mappings/realm/composite, which counts a role
# held through a group or a composite role too, as the ID token's roles claim does) name admin. It guards the lock-out
# risk of the built-in roles: without admin the first administrator signs in as a lower role. Two reads (the realm for
# the marker, then the roles), read-only. An account that no longer exists (kcadm's own not-found line for exactly that
# read) passes with an information line, as in first_admin_check; any other failed read, or an answer that is not a list
# of roles, fails.
first_admin_role_check() {
  local pw="$1" label="$2" realm id roles got rc=0
  realm="$(kc_get "$pw" realms/cubebi)" || { bad "$label" "realm cubebi could not be read"; return; }
  id="$(printf '%s' "$realm" | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["attributes"]["cubebi_first_admin"].split()[-1])' 2>/dev/null)"
  [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { bad "$label" "the marker's user id could not be read"; return; }
  roles="$(kc_raw "$pw" "users/$id/role-mappings/realm/composite" -r cubebi)" || rc=$?
  if [ "$rc" -ne 0 ]; then
    if printf '%s\n' "$roles" | grep -qxF "Resource not found for url: http://localhost:8080/auth/admin/realms/cubebi/users/$id/role-mappings/realm/composite"; then
      ok "$label"; info "first administrator: the marker's account is missing, so it holds no role"
    else
      bad "$label" "the realm roles of the marker's account could not be read"
    fi
    return
  fi
  got="$(printf '%s' "$roles" | sed -n '/^\[/,$p' | python3 -I -c "$FIRST_ADMIN_ROLE_PY" 2>/dev/null)"
  case "$got" in
    yes) ok "$label" ;;
    no) bad "$label" "the marker's account does not hold the realm role admin, so it would sign in as a lower role" ;;
    *) bad "$label" "the realm roles of the marker's account were not a readable list" ;;
  esac
}
# realm_env <container> <key>: one environment value of a container's configuration (docker inspect, nothing else of it
# printed); empty when it is not set.
realm_env() {
  docker inspect -f '{{range .Config.Env}}{{$kv := split . "="}}{{if eq (index $kv 0) "'"$2"'"}}{{index $kv 1}}{{end}}{{end}}' "$1" 2>/dev/null
}

# ---- The sign-in routes (plan 1.3 package 2, step 11; ADR 0025) --------------------------------------------------------
# SIGNIN_PY <mode> <app address>: reads one answer's status line and headers (curl -D -) on stdin and prints "OK ..." or
# what is wrong. It never prints a cookie's value or a state; for login it prints the SHA-256 of the state and of the
# challenge, so two answers can be compared.
#   login     302 to realm cubebi's authorization endpoint on <app>/auth with exactly client_id=bi-platform,
#             response_type=code, redirect_uri=<app>/api/auth/callback, scope=openid, state and nonce of at least 43
#             base64url characters, a 43-character code_challenge, code_challenge_method=S256 and max_age=36000 (no
#             code_verifier, no prompt), Cache-Control: no-store, and exactly one Set-Cookie: the sign-in cookie, named
#             cubebi_signin_ and the first 8 hexadecimal characters of the SHA-256 of state, HttpOnly; Secure;
#             SameSite=Lax; Path=/api/auth; Max-Age at most 600, whose value does not contain the state;
#   redirect  (the expected Location as a third argument) 302 there, no-store, no Set-Cookie;
#   callback  302 to <app>/#/sign-in?error=state, no-store, and no cubebi_session among the cookies it sets.
SIGNIN_PY='
import hashlib, re, sys, urllib.parse
mode, app = sys.argv[1], sys.argv[2]
lines = [l.rstrip("\r") for l in sys.stdin.read().split("\n")]
blocks, cur = [], []
for l in lines:
    if l.startswith("HTTP/"):
        cur = [l]; blocks.append(cur)
    elif cur:
        cur.append(l)
if not blocks:
    print("no answer"); sys.exit(0)
head = [l for l in blocks[-1] if l]
status = head[0].split(" ")[1] if len(head[0].split(" ")) > 1 else ""
hdrs = []
for l in head[1:]:
    if ":" in l:
        k, v = l.split(":", 1); hdrs.append((k.strip().lower(), v.strip()))
get = lambda n: [v for k, v in hdrs if k == n]
bad = []
if status != "302":
    bad.append("status %s, wanted 302" % status)
if get("cache-control") != ["no-store"]:
    bad.append("Cache-Control %s, wanted no-store" % get("cache-control"))
loc = (get("location") or [""])[0]
cookies = get("set-cookie")
if mode == "login":
    u = urllib.parse.urlsplit(loc)
    if "%s://%s%s" % (u.scheme, u.netloc, u.path) != app + "/auth/realms/cubebi/protocol/openid-connect/auth":
        bad.append("Location is not realm cubebi'"'"'s authorization endpoint on " + app + "/auth")
    q = urllib.parse.parse_qs(u.query, keep_blank_values=True)
    if any(len(v) != 1 for v in q.values()):
        bad.append("a parameter appears twice")
    q = {k: v[0] for k, v in q.items()}
    want = ["client_id", "code_challenge", "code_challenge_method", "max_age", "nonce", "redirect_uri", "response_type", "scope", "state"]
    if sorted(q) != want:
        bad.append("parameters %s, wanted exactly %s" % (",".join(sorted(q)), ",".join(want)))
    fixed = {"client_id": "bi-platform", "response_type": "code", "redirect_uri": app + "/api/auth/callback",
             "scope": "openid", "code_challenge_method": "S256", "max_age": "36000"}
    for k, v in fixed.items():
        if q.get(k) != v:
            bad.append("%s is %r, wanted %r" % (k, q.get(k), v))
    b64 = re.compile(r"^[A-Za-z0-9_-]+$")
    state, nonce, ch = q.get("state", ""), q.get("nonce", ""), q.get("code_challenge", "")
    if not (b64.match(state) and len(state) >= 43): bad.append("state is not at least 43 base64url characters")
    if not (b64.match(nonce) and len(nonce) >= 43): bad.append("nonce is not at least 43 base64url characters")
    if not (b64.match(ch) and len(ch) == 43): bad.append("code_challenge is not 43 base64url characters")
    if len(cookies) != 1:
        bad.append("%d Set-Cookie headers, wanted exactly the sign-in cookie" % len(cookies))
    else:
        parts = [x.strip() for x in cookies[0].split(";")]
        name, _, value = parts[0].partition("=")
        if name != "cubebi_signin_" + hashlib.sha256(state.encode()).hexdigest()[:8]:
            bad.append("the cookie is not named cubebi_signin_<first 8 of the SHA-256 of state>")
        if not value or (state and state in value):
            bad.append("the cookie value is empty or holds the state")
        if parts[1:5] != ["HttpOnly", "Secure", "SameSite=Lax", "Path=/api/auth"]:
            bad.append("the cookie attributes are %s" % parts[1:])
        m = re.fullmatch(r"Max-Age=(\d+)", parts[5]) if len(parts) == 6 else None
        if not m or not 0 < int(m.group(1)) <= 600:
            bad.append("the cookie has no Max-Age from 1 to 600 (or more attributes)")
    if not bad:
        print("OK", hashlib.sha256(state.encode()).hexdigest()[:16], hashlib.sha256(ch.encode()).hexdigest()[:16]); sys.exit(0)
elif mode == "redirect":
    if loc != sys.argv[3]: bad.append("Location is not " + sys.argv[3])
    if cookies: bad.append("%d Set-Cookie headers, wanted none" % len(cookies))
elif mode == "callback":
    if loc != app + "/#/sign-in?error=state": bad.append("Location is not %s/#/sign-in?error=state" % app)
    if any(c.startswith("cubebi_session=") and "Max-Age=0" not in c for c in cookies): bad.append("it sets cubebi_session")
else:
    bad.append("unknown mode " + mode)
print("; ".join(bad) if bad else "OK")
'
signin_answer() { python3 -I -c "$SIGNIN_PY" "$@" 2>/dev/null || echo "the analysis could not run"; }

# INSIDE_JS: run in <prefix>-platform with node (read-only; the client secret is read there from the container's own
# environment and never leaves it). With argument "discovery" it compares realm cubebi's discovery document, read
# inside the network, with the endpoint table of plan 1.3 package 2 step 2 (argument 2: the app's address), row by row,
# and the platform's own KEYCLOAK_PUBLIC_URL and KEYCLOAK_URL with what it must be given. With "probe" it sends one
# token request with a made-up code and the platform's own client credentials (HTTP Basic, as the platform does) and
# prints the status and the OAuth error: Keycloak answers invalid_grant when it accepts the secret (invalid_client or
# unauthorized_client when not). Keycloak stores nothing for it (login events are off) and may log one WARN line.
INSIDE_JS='
const [mode, app] = process.argv.slice(2); // node - <mode> <app>: argv[1] is "-"
const pub = `${app}/auth/realms/cubebi`;
const int = "http://keycloak:8080/auth/realms/cubebi";
const sig = AbortSignal.timeout(30000);
(async () => {
  if (mode === "discovery") {
    const d = await (await fetch(`${int}/.well-known/openid-configuration`, { signal: sig })).json();
    const rows = {
      issuer: pub,
      authorization_endpoint: `${pub}/protocol/openid-connect/auth`,
      end_session_endpoint: `${pub}/protocol/openid-connect/logout`,
      revocation_endpoint: `${pub}/protocol/openid-connect/revoke`,
      token_endpoint: `${int}/protocol/openid-connect/token`,
      jwks_uri: `${int}/protocol/openid-connect/certs`,
      userinfo_endpoint: `${int}/protocol/openid-connect/userinfo`,
      introspection_endpoint: `${int}/protocol/openid-connect/token/introspect`,
    };
    const bad = Object.entries(rows).filter(([k, v]) => d[k] !== v).map(([k]) => `${k} is ${JSON.stringify(d[k])}`);
    if (process.env.KEYCLOAK_PUBLIC_URL !== `${app}/auth`) bad.push("the platform'"'"'s KEYCLOAK_PUBLIC_URL is not the app'"'"'s /auth");
    if (process.env.KEYCLOAK_URL !== "http://keycloak:8080/auth") bad.push("the platform'"'"'s KEYCLOAK_URL is not http://keycloak:8080/auth");
    console.log(bad.length ? bad.join("; ") : "OK");
  } else if (mode === "probe") {
    const enc = (s) => encodeURIComponent(s);
    const basic = Buffer.from(`${enc("bi-platform")}:${enc(process.env.KEYCLOAK_PLATFORM_CLIENT_SECRET || "")}`).toString("base64");
    const body = new URLSearchParams({ grant_type: "authorization_code", code: "verify-sh-made-up-code",
      redirect_uri: `${app}/api/auth/callback`, code_verifier: "verify-sh-made-up-verifier-0123456789abcdefghijk" });
    const r = await fetch(`${int}/protocol/openid-connect/token`, { method: "POST", signal: sig, body,
      headers: { authorization: `Basic ${basic}`, "content-type": "application/x-www-form-urlencoded" } });
    const j = await r.json().catch(() => ({}));
    console.log(`${r.status} ${typeof j.error === "string" && /^[a-z_]{1,40}$/.test(j.error) ? j.error : "none"}`);
  }
})().catch(() => console.log("unreadable"));
'
inside_platform() { printf '%s' "$INSIDE_JS" | docker exec -i "$P-platform" node - "$@" 2>/dev/null || echo unreadable; }

# CUBE_JS: the data checks' requests to Cube (plan 1.3 package 3, D-1.3-d), run in <prefix>-platform with node and sent
# inside the network to http://cube:4000/cubejs-api/v1/<path>, never through the platform's routes, which need a
# session from package 4 on (this script never signs in). It signs its own token there, HS256 with the container's
# CUBEJS_API_SECRET read from process.env (subject cubebi-verify, valid for one hour, with the groups all-countries and
# finance in cubeCloud.groups, so that the access policies of plan 1.4 package 2 let it see every row and every
# measure, and no user attribute; rule 3 of that plan; and the role developer in cubebi.role, the lowest whose API
# scopes hold the sql scope its convert-query and sql-filters requests need, plan 1.4 package 7), so the secret never leaves the
# container and is on no command line; it prints only Cube's answer, never the token. Cube's query-log hook records
# these queries with user_sub cubebi-verify. Arguments: <method> <path> [query or body] [request id]: for GET the third
# is the query, sent as ?query=…; for POST it is the JSON body. A request id is sent as x-request-id (Cube keeps it, and
# may add -span-N). Every request has a time limit of 30 seconds; a failure prints {"error":"unreadable: <name>"}.
CUBE_JS='
const crypto = require("node:crypto");
const [method, path, arg, rid] = process.argv.slice(2); // node - <method> <path> …: argv[1] is "-"
const secret = process.env.CUBEJS_API_SECRET || "";
const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
(async () => {
  if (!secret) { console.log(JSON.stringify({ error: "unreadable: no CUBEJS_API_SECRET in the platform container" })); return; }
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub: "cubebi-verify", cubeCloud: { groups: ["all-countries", "finance"], userAttributes: {} }, cubebi: { role: "developer" }, iat: now, exp: now + 3600 };
  const signed = `${part({ alg: "HS256", typ: "JWT" })}.${part(claims)}`;
  const token = `${signed}.${crypto.createHmac("sha256", secret).update(signed).digest("base64url")}`;
  let url = `http://cube:4000/cubejs-api/v1/${path}`;
  const headers = { authorization: token };
  if (rid) headers["x-request-id"] = rid;
  const init = { method, headers, signal: AbortSignal.timeout(30000) };
  if (method === "GET" && arg) url += `?query=${encodeURIComponent(arg)}`;
  if (method === "POST") { headers["content-type"] = "application/json"; init.body = arg || "{}"; }
  const r = await fetch(url, init);
  process.stdout.write(await r.text());
})().catch((e) => console.log(JSON.stringify({ error: `unreadable: ${e && e.name ? e.name : "error"}` })));
'
cube_inside() {
  printf '%s' "$CUBE_JS" | docker exec -i "$P-platform" node - "$@" 2>/dev/null ||
    echo '{"error":"unreadable: docker exec in the platform container failed"}'
}
# ---- Access policies on the sample model (plan 1.4 package 2, task 1.4.2, ADR 0030) ------------------------------------
# The identities of the acceptance checks are made-up apitest-verify-… subjects in tokens signed inside <prefix>-platform
# with its own CUBEJS_API_SECRET (rule 4 of plan 1.4), as the data checks' tokens are; only the subject, the groups,
# the country and the role developer in cubebi.role (plan 1.4 package 7, ADR 0034) are in them (rule 3). ACCESS_PY builds the requests (requests), ACCESS_JS sends them from inside
# <prefix>-platform to http://cube:4000 and prints a summary of each answer (never a token, never the secret), and
# ACCESS_PY judges the summaries against the database's own sums for the same rows (judge), printing one line per check:
# "ok<TAB>label" or "bad<TAB>label<TAB>why". Only counts, sums compared as "=", masks and errors are printed.
ACCESS_A="Germany"; ACCESS_B="France"
ACCESS_CHECKS=44   # the lines ACCESS_PY judge prints: 16 + 4 for the six identities, 7 more, 9 + 3 + 1 for G1 B1 and S1,
                   # 3 + 1 for the join condition (G1 pass 2 S1)
ACCESS_JS='
const crypto = require("node:crypto");
const secret = process.env.CUBEJS_API_SECRET || "";
const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sign = (p) => { const s = `${part({ alg: "HS256", typ: "JWT" })}.${part(p)}`; return `${s}.${crypto.createHmac("sha256", secret).update(s).digest("base64url")}`; };
const short = (k) => k.includes(".") ? k.slice(k.lastIndexOf(".") + 1) : k;
// summary of rows given as objects: per column the number of nulls and of values, the sum of the numbers, and the
// distinct values (up to 30); the rows themselves when there are at most 20.
function summarise(rows, preagg) {
  const cols = {};
  for (const r of rows) for (const [k, v] of Object.entries(r)) {
    const c = (cols[short(k)] ||= { nulls: 0, values: 0, sum: 0, distinct: [] });
    if (v === null || v === undefined) { c.nulls++; continue; }
    c.values++;
    const n = Number(v); if (Number.isFinite(n)) c.sum += n;
    if (c.distinct.length <= 30 && !c.distinct.includes(v)) c.distinct.push(v);
  }
  const out = { rows: rows.length, preagg, cols };
  if (rows.length <= 20) out.data = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [short(k), v])));
  return out;
}
async function one(q) {
  if (!q.as || typeof q.as.sub !== "string" || !q.as.sub.startsWith("apitest-")) return { error: "refused: not an apitest- subject" };
  const now = Math.floor(Date.now() / 1000);
  const token = sign({ ...q.as, iat: now, exp: now + 600 });
  for (let i = 0; i < 60; i++) {
    let url = `http://cube:4000/cubejs-api/v1/${q.path}`;
    const init = { method: q.method, headers: { authorization: token }, signal: AbortSignal.timeout(30000) };
    if (q.method === "GET" && q.arg) url += `?query=${encodeURIComponent(q.arg)}`;
    if (q.method === "POST") { init.headers["content-type"] = "application/json"; init.body = q.arg; }
    const r = await fetch(url, init);
    const text = await r.text();
    if (text.includes("Continue wait")) { await new Promise((s) => setTimeout(s, 1000)); continue; }
    if (q.path === "cubesql") {
      const lines = text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
      const head = lines[0] || {};
      const err = lines.find((l) => l.error);
      if (err) return { status: r.status, error: String(err.error).slice(0, 200) };
      const names = (head.schema || []).map((c) => c.name);
      const rows = lines.slice(1).flatMap((l) => l.data || []).map((a) => Object.fromEntries(a.map((v, i) => [names[i], v])));
      return { status: r.status, ...summarise(rows, Object.keys(head.usedPreAggregations || {})) };
    }
    const body = JSON.parse(text);
    if (q.path === "meta") return { status: r.status, views: (body.cubes || []).map((c) => ({ name: c.name, measures: c.measures.map((m) => m.name), dimensions: c.dimensions.map((d) => d.name) })) };
    if (body.error) return { status: r.status, error: String(body.error).slice(0, 200) };
    return { status: r.status, ...summarise(body.data || [], Object.keys(body.usedPreAggregations || {})) };
  }
  return { error: "still waiting after 60 tries" };
}
(async () => {
  if (!secret) { console.log(JSON.stringify({ error: "no CUBEJS_API_SECRET in the platform container" })); return; }
  const reqs = JSON.parse(Buffer.from(process.env.CUBEBI_VERIFY_REQUESTS || "", "base64").toString("utf8"));
  const out = {};
  for (const q of reqs) {
    try { out[q.key] = await one(q); } catch (e) { out[q.key] = { error: `unreadable: ${e && e.name ? e.name : "error"}` }; }
  }
  console.log(JSON.stringify(out));
})().catch((e) => console.log(JSON.stringify({ error: `unreadable: ${e && e.name ? e.name : "error"}` })));
'
ACCESS_PY='
import base64, json, os, sys
A, B = os.environ["ACCESS_A"], os.environ["ACCESS_B"]
PRE = "prod_pre_aggregations.line_items_revenue_by_day"
M4 = ["revenue", "cost", "gross_profit", "gross_margin"]
MASKED = ["cost", "gross_profit", "gross_margin"]
# Every identity here carries the role developer in cubebi.role (plan 1.4 package 7): its statements include ones Cube
# pushes down, which need the API scope sql, and its expected results are unchanged. A role decides no row and no mask.
DEV = {"cubebi": {"role": "developer"}}
def who(sub, groups, country):
    return {"sub": sub, "cubeCloud": {"groups": groups, "userAttributes": {"country": country} if country else {}}, **DEV}
# name: (token payload, rows: "own" | "all" | "none", true values: True | False | None)
IDS = [
    ("finance + country A", who("apitest-verify-finance-a", ["finance"], A), "own", True),
    ("country A without finance", who("apitest-verify-country-a", [], A), "own", False),
    ("all-countries without finance", who("apitest-verify-all-countries", ["all-countries"], A), "all", False),
    ("all-countries + finance", who("apitest-verify-all-finance", ["all-countries", "finance"], A), "all", True),
    ("finance without a country", who("apitest-verify-finance-nocountry", ["finance"], None), "none", None),
    ("no group and no country", who("apitest-verify-nothing", [], None), "none", None),
]
CLAIMS = [
    ("no cubeCloud claim", {"sub": "apitest-verify-no-claims", **DEV}),
    ("groups not a list", {"sub": "apitest-verify-groups-string", "cubeCloud": {"groups": "finance", "userAttributes": {"country": A}}, **DEV}),
    ("no groups claim", {"sub": "apitest-verify-no-groups", "cubeCloud": {"userAttributes": {"country": A}}, **DEV}),
]
def load(q): return ("GET", "load", json.dumps(q))
def sql(stmt): return ("POST", "cubesql", json.dumps({"query": stmt}))
SM = lambda ms: ["sales." + m for m in ms]
SEL = ", ".join("MEASURE(%s) AS %s" % (m, m) for m in M4)
CITY = [{"member": "sales.city", "operator": "set"}]
SHAPES = {   # key: (request, served by revenue_by_day)
    "load-total": (load({"measures": SM(M4)}), True),
    "load-country": (load({"measures": SM(M4), "dimensions": ["sales.country"]}), True),
    "load-channel": (load({"measures": SM(M4), "dimensions": ["sales.channel"]}), True),
    "load-masked": (load({"measures": SM(MASKED)}), True),
    "load-total-raw": (load({"measures": SM(M4), "filters": CITY}), False),
    "load-city-raw": (load({"measures": SM(M4), "dimensions": ["sales.city", "sales.country"]}), False),
    "sql-total": (sql("SELECT %s FROM sales" % SEL), True),
    "sql-country": (sql("SELECT country, %s FROM sales GROUP BY 1" % SEL), True),
    "sql-masked": (sql("SELECT MEASURE(cost) AS cost, MEASURE(gross_profit) AS gross_profit, MEASURE(gross_margin) AS gross_margin FROM sales"), True),
    "sql-city-raw": (sql("SELECT city, country, %s FROM sales GROUP BY 1, 2" % SEL), False),
}
# G1 B1 and S1: the identities that may not read the masked measures (country A, all-countries) and the one without
# a country; the statements per masked measure (SELECT, HAVING) and per view.
B1_IDS = [1, 2, 5]
B1_FUNS = {"AVG": "AVG({m})", "MIN": "MIN({m})", "MAX": "MAX({m})", "COUNT(DISTINCT)": "COUNT(DISTINCT {m})",
           "SUM FILTER": "SUM({m}) FILTER (WHERE channel IS NOT NULL)"}
def b1_statements(m):
    out = {}
    for fn, f in B1_FUNS.items():
        e = f.format(m=m)
        sel = "SELECT %s AS v FROM sales" % e if fn == "SUM FILTER" else "SELECT channel, %s AS v FROM sales GROUP BY 1" % e
        out[fn] = (sel, "SELECT channel, MEASURE(revenue) AS r FROM sales GROUP BY 1 HAVING %s > 0" % e)
    return out
# (SELECT 1 FROM a view is not among them: cubesql answers it alone, with constant rows up to its limit, and never
# asks Cube or the database; a large OFFSET changes nothing.)
def s1_statements(view):
    return ["SELECT SUM(1) AS v FROM %s" % view, "SELECT COUNT(1) AS v FROM %s" % view, "SELECT COUNT(*) AS v FROM %s" % view]
# G1 pass 2 S1 (D-1.4-e): sales joined to a grouped subquery of orders_overview (the shape cubesql 1.8.35 sends to
# Cube as a subquery join; a subquery of sales itself it does not), with cost in the join condition, inner and left,
# alone and beside the key country. Cube collects no member from a join condition, so a masked one would be compared
# unmasked there; the hook refuses a condition naming a member the query does not name elsewhere. cubesql 1.8.35 never
# sends cost in the condition: it refuses these statements itself or keeps cost out of the join and reads every member
# of an ungrouped scan, which the hook refuses as masked (the probe of fix round 2). JOIN_KEY is the pass-through.
JOIN_SUB = "(SELECT country, MEASURE(count) AS n FROM orders_overview GROUP BY 1)"
def join_statement(kind, on):
    return "SELECT s.country, MEASURE(s.revenue) AS r FROM sales s %s %s t ON %s GROUP BY 1" % (kind, JOIN_SUB, on)
JOIN_COST = {"inner, cost alone": join_statement("JOIN", "s.cost > t.n"),
             "left, cost alone": join_statement("LEFT JOIN", "s.cost > t.n"),
             "inner, country and cost": join_statement("JOIN", "s.country = t.country AND s.cost > t.n"),
             "left, country and cost": join_statement("LEFT JOIN", "s.country = t.country AND s.cost > t.n")}
JOIN_KEY = join_statement("JOIN", "s.country = t.country")
# The refusals a check that allows "an error" accepts (ADR 0030), one text per refusal and the same texts as the
# authorisation test matrix (tests/api/access-lib.mjs; the self-test checks that each text below is in that file): the
# hook\x27s; cubesql\x27s for an aggregate it cannot rewrite (two) and for a join it cannot send to Cube (two, the ones
# JOIN_REFUSALS accepts for the identities without finance that these checks ask; cubesql gives the finance identities a
# third, pushdown, which only the matrix pins); Cube\x27s for
# a cube named instead of a view (load, cubesql) and for a __user switch; and Cube Store\x27s for the masked measures
# alone of a person who sees every row. Each check accepts only the texts named for its kind. Any other error (a
# time-out, a 401 or 403, "still waiting", a broken statement) is not a refusal and fails the check (G1 pass 2, a note).
REFUSALS = {"masked": "CubeBI refuses this query: it computes a masked member through an expression",
            "memberless": "CubeBI refuses this query: it names no member of a view",
            "join": "CubeBI refuses this query: its join condition names a member the query does not name elsewhere",
            "unreadable": "CubeBI refuses this query: its members could not be read",
            "aggregation": "Measure aggregation type doesn\x27t match",
            "filter": "This feature is not implemented: FILTER not supported",
            "undetected": "Can\x27t detect Cube query and it may be not supported yet",
            "leftjoin": "This feature is not implemented: Unsupported expressions in Left JOIN",
            "pushdown": "This query is required to be pushed down due to use of MEASURE() function but planner wasn\x27t able to",
            "hidden": "You requested hidden member",
            "notable": "Error during planning: Table or CTE with name",
            "user": "You cannot change security context via __user",
            "cubestore": "must either specify a row count or at least one column"}
B1_REFUSALS = ("masked", "aggregation", "filter")
JOIN_REFUSALS = ("join", "masked", "undetected", "leftjoin")
# refusal_problem(r, allowed): None when the answer r is an error holding one of the allowed refusal texts, otherwise
# what is wrong with it (no answer, an answer that is not an error, another error).
def refusal_problem(r, allowed):
    if not r: return "no answer"
    e = r.get("error")
    if not isinstance(e, str) or not e: return "not an error"
    if any(REFUSALS[k] in e for k in allowed): return None
    return "an error that is not a refusal (%s): %s" % (", ".join(allowed), e[:120])
GROUPS = [("load, served by revenue_by_day", ["load-total", "load-country", "load-channel", "load-masked"]),
          ("load, not served by revenue_by_day", ["load-total-raw", "load-city-raw"]),
          ("cubesql, served by revenue_by_day", ["sql-total", "sql-country", "sql-masked"]),
          ("cubesql, not served by revenue_by_day", ["sql-city-raw"])]
def requests():
    out = []
    add = lambda key, who, r: out.append({"key": key, "as": who, "method": r[0], "path": r[1], "arg": r[2]})
    for i, (_, tok, _, _) in enumerate(IDS):
        for k, (r, _) in SHAPES.items():
            add("id%d:%s" % (i, k), tok, r)
        add("id%d:orders-load" % i, tok, load({"measures": ["orders_overview.count"], "dimensions": ["orders_overview.country"]}))
        add("id%d:orders-sql" % i, tok, sql("SELECT MEASURE(count) AS count FROM orders_overview"))
    a, fa, n = IDS[1][1], IDS[0][1], IDS[5][1]
    add("mask-filter", a, load({"measures": ["sales.revenue"], "dimensions": ["sales.channel"], "filters": [{"member": "sales.cost", "operator": "gt", "values": ["0"]}]}))
    add("mask-plain", a, load({"measures": ["sales.revenue", "sales.cost"], "dimensions": ["sales.channel"]}))
    # Ordering by the masked measure, ascending and descending, each with the channel as the second key: with cost
    # null on every row both come back in channel order; were the real value used, the two orders would differ.
    for d in ("asc", "desc"):
        add("mask-order-" + d, a, load({"measures": ["sales.revenue", "sales.cost"], "dimensions": ["sales.channel"], "order": {"sales.cost": d, "sales.channel": "asc"}}))
        add("mask-sql-order-" + d, a, sql("SELECT channel, MEASURE(revenue) AS revenue, MEASURE(cost) AS cost FROM sales GROUP BY 1 ORDER BY 3 %s, 1" % d.upper()))
    add("mask-sql-having", a, sql("SELECT channel, MEASURE(revenue) AS revenue FROM sales GROUP BY 1 HAVING MEASURE(cost) > 0"))
    # G1 B1 (plan 1.4 package 2, D-1.4-b): a masked measure aggregated by another function or with a filter, which
    # cubesql sends as a member expression over it, in SELECT and in HAVING; and G1 S1: statements that name no member.
    for i in B1_IDS:
        for m in MASKED:
            for fn, (sel, hav) in b1_statements(m).items():
                add("b1:%d:%s:%s:select" % (i, m, fn), IDS[i][1], sql(sel))
                add("b1:%d:%s:%s:having" % (i, m, fn), IDS[i][1], sql(hav))
        for view in ("sales", "orders_overview"):
            for j, stmt in enumerate(s1_statements(view)):
                add("s1:%d:%s:%d" % (i, view, j), IDS[i][1], sql(stmt))
        for label, stmt in JOIN_COST.items():
            add("join:%d:%s" % (i, label), IDS[i][1], sql(stmt))
    for i in (0, 1):
        add("join-key:%d" % i, IDS[i][1], sql(JOIN_KEY))
    add("b1-finance", fa, sql("SELECT MIN(cost) AS v, MAX(cost) AS w, AVG(cost) AS x, MEASURE(line_count) AS n FROM sales"))
    add("user-switch", a, sql("SELECT MEASURE(revenue) AS revenue FROM sales WHERE __user = \x27apitest-verify-all-finance\x27"))
    add("cube-load", a, load({"measures": ["line_items.revenue", "line_items.cost"]}))
    add("cube-sql", a, sql("SELECT MEASURE(cost) AS cost FROM line_items"))
    for nm, tok in (("a", a), ("fa", fa)):
        add("other-load-" + nm, tok, load({"measures": ["sales.revenue", "sales.cost"], "dimensions": ["sales.country"], "filters": [{"member": "sales.country", "operator": "equals", "values": [B]}]}))
        add("other-sql-" + nm, tok, sql("SELECT country, MEASURE(revenue) AS revenue FROM sales WHERE country = \x27%s\x27 GROUP BY 1" % B))
    for j, (_, tok) in enumerate(CLAIMS):
        add("claims%d:sales-load" % j, tok, load({"measures": SM(M4), "dimensions": ["sales.country"]}))
        add("claims%d:sales-sql" % j, tok, sql("SELECT country, %s FROM sales GROUP BY 1" % SEL))
        add("claims%d:orders-load" % j, tok, load({"measures": ["orders_overview.count"], "dimensions": ["orders_overview.country"]}))
        add("claims%d:orders-sql" % j, tok, sql("SELECT country, MEASURE(count) AS count FROM orders_overview GROUP BY 1"))
    add("meta-all", IDS[3][1], ("GET", "meta", ""))
    return out
def rule6_requests(res):
    # For every view meta lists for all-countries + finance: the first dimension and every measure, for no group and
    # no country.
    out = []
    for v in (res.get("meta-all") or {}).get("views") or []:
        q = {"measures": v["measures"]}
        if v["dimensions"]:
            q["dimensions"] = v["dimensions"][:1]
        out.append({"key": "rule6:" + v["name"], "as": IDS[5][1], "method": "GET", "path": "load", "arg": json.dumps(q)})
    return out
def near(a, b, tol=0.05): return a is not None and b is not None and abs(a - b) <= tol
def judge(res, truth, broken):
    lines = []
    def emit(label, problems):
        problems = ([broken] if broken else []) + problems
        lines.append("ok\t%s" % label if not problems else "bad\t%s\t%s" % (label, "; ".join(problems)[:600]))
    countries = sorted(truth)
    truth = dict(truth); truth.setdefault(A, (0.0, 0.0, 0, 0, None, None))
    for i, (name, _, scope, true_values) in enumerate(IDS):
        want = {"own": [A], "all": countries, "none": []}[scope]
        rev = sum(truth[c][0] for c in want); cost = sum(truth[c][1] for c in want); orders = sum(truth[c][2] for c in want)
        groups = GROUPS if scope != "none" else [("load, served and not served by revenue_by_day", GROUPS[0][1] + GROUPS[1][1]),
                                                 ("cubesql, served and not served by revenue_by_day", GROUPS[2][1] + GROUPS[3][1])]
        for gname, keys in groups:
            probs = []
            for k in keys:
                r = res.get("id%d:%s" % (i, k)) or {}
                served = SHAPES[k][1]
                if r.get("error"):
                    if k.endswith("masked") and true_values is not True and refusal_problem(r, ("cubestore",)) is None:
                        continue   # masked measures alone: Cube Store\x27s refusal is allowed (point 4), never a value
                    probs.append("%s: error %s" % (k, r["error"])); continue
                if scope != "none" and not r.get("rows"):
                    probs.append("%s: no rows (wanted the person%s rows)" % (k, "\x27s")); continue
                if k.endswith("masked") and true_values is False:
                    # One null row per underlying row of the person own scope (the rows of the rollup, up to the limit).
                    limit = 10000 if k.startswith("load") else 50000
                    want_rows = min(sum(truth[c][3] for c in want), limit)
                    if r.get("rows") != want_rows:
                        probs.append("%s: %s rows, wanted %d (the rollup rows of the person%s scope)" % (k, r.get("rows"), want_rows, "\x27s"))
                if (PRE in (r.get("preagg") or [])) != served:
                    probs.append("%s: served by revenue_by_day is %s, wanted %s" % (k, PRE in (r.get("preagg") or []), served))
                cols = r.get("cols") or {}
                c = lambda m: cols.get(m) or {"nulls": 0, "values": 0, "sum": 0, "distinct": []}
                if scope == "none":
                    if any(c(m)["values"] for m in cols):
                        probs.append("%s: %d rows with values (wanted none)" % (k, r.get("rows", 0)))
                    continue
                if "country" in cols and sorted(c("country")["distinct"]) != want:
                    probs.append("%s: %d countries (wanted %d)" % (k, len(c("country")["distinct"]), len(want)))
                if "revenue" in cols and not near(c("revenue")["sum"], rev):
                    probs.append("%s: revenue differs from the database sum of the same rows" % k)
                if true_values:
                    if c("cost")["nulls"] or not near(c("cost")["sum"], cost):
                        probs.append("%s: cost is not the database sum of the same rows" % k)
                    if c("gross_profit")["nulls"] or not near(c("gross_profit")["sum"], rev - cost):
                        probs.append("%s: gross_profit is not revenue minus cost" % k)
                    if c("gross_margin")["values"] != r.get("rows"):
                        probs.append("%s: gross_margin has nulls" % k)
                    if r.get("rows") == 1 and c("gross_margin")["values"] and not near(c("gross_margin")["sum"], 100.0 * (rev - cost) / rev, 0.01):
                        probs.append("%s: gross_margin is not 100 * (revenue - cost) / revenue" % k)
                else:
                    if any(c(m)["values"] for m in MASKED):
                        probs.append("%s: a masked measure has a value" % k)
            emit("access, %s: %s (%s, cost %s)" % (name, gname, {"own": "only country A rows", "all": "every row", "none": "no rows"}[scope],
                 {True: "and margin true", False: "and margin masked", None: "n/a"}[true_values]), probs)
    probs = []
    for i, (name, _, scope, _) in enumerate(IDS):
        want = {"own": [A], "all": countries, "none": []}[scope]
        orders = sum(truth[c][2] for c in want)
        rl, rs = res.get("id%d:orders-load" % i) or {}, res.get("id%d:orders-sql" % i) or {}
        for k, r in (("load", rl), ("cubesql", rs)):
            if r.get("error"): probs.append("%s %s: error %s" % (name, k, r["error"])); continue
            got = int((r.get("cols") or {}).get("count", {}).get("sum", 0))
            if got != orders: probs.append("%s %s: %d orders, wanted %d" % (name, k, got, orders))
        if not rl.get("error") and sorted((rl.get("cols") or {}).get("country", {}).get("distinct", [])) != want:
            probs.append("%s load: the countries are not the ones wanted" % name)
    emit("access, orders_overview: the order counts of the person%s own rows, every row or none, for the six identities (load and cubesql)" % "\x27s", probs)
    probs = []
    f, p, h = (res.get(k) or {} for k in ("mask-filter", "mask-plain", "mask-sql-having"))
    if f.get("error") or f.get("rows") != 0: probs.append("load filtering on cost: %s rows (wanted none)" % f.get("rows", f.get("error")))
    if h.get("error") or h.get("rows") != 0: probs.append("cubesql HAVING on cost: %s rows (wanted none)" % h.get("rows", h.get("error")))
    key = lambda r: sorted((x.get("channel"), x.get("revenue")) for x in (r.get("data") or []))
    seq = lambda r: [(x.get("channel"), x.get("revenue")) for x in (r.get("data") or [])]
    for kind, prefix in (("load", "mask-order-"), ("cubesql", "mask-sql-order-")):
        up, down = res.get(prefix + "asc") or {}, res.get(prefix + "desc") or {}
        if up.get("error") or down.get("error") or not key(p) or key(up) != key(p) or key(down) != key(p):
            probs.append("%s ordering on cost: not the same rows" % kind)
        elif any((r.get("cols") or {}).get("cost", {}).get("values") for r in (up, down)):
            probs.append("%s ordering on cost: cost has a value" % kind)
        elif seq(up) != seq(down) or seq(up) != sorted(seq(up)):
            probs.append("%s ordering on cost: ascending and descending differ (the order depends on the real value)" % kind)
    emit("access, refusal: country A without finance, filtering on cost gives no rows, ordering on it (ascending and descending) the same rows in the same order with cost null (load and cubesql)", probs)
    u = res.get("user-switch") or {}
    why = refusal_problem(u, ("user",))
    emit("access, refusal: a cubesql __user switch is refused, with no data", [why] if why else [])
    probs = []
    for k, kind, status in (("cube-load", "hidden", 500), ("cube-sql", "notable", 200)):
        r = res.get(k) or {}
        why = refusal_problem(r, (kind,))
        if why: probs.append("%s: %s" % (k, why))
        elif r.get("status") != status: probs.append("%s: HTTP %s, wanted %d" % (k, r.get("status"), status))
    emit("access, refusal: a query naming the cube line_items instead of a view is refused (load and cubesql)", probs)
    probs = []
    for k in ("other-load-a", "other-sql-a", "other-load-fa", "other-sql-fa"):
        r = res.get(k) or {}
        if r.get("error") or r.get("rows") != 0: probs.append("%s: %s" % (k, r.get("error") or "%s rows" % r.get("rows")))
    emit("access, refusal: country A (with and without finance) filtering on country B gets no rows (load and cubesql)", probs)
    probs = []
    for j, (nm, _) in enumerate(CLAIMS):
        for k in ("sales-load", "sales-sql", "orders-load", "orders-sql"):
            r = res.get("claims%d:%s" % (j, k)) or {}
            if r.get("error"): probs.append("%s %s: error %s" % (nm, k, r["error"])); continue
            if r.get("rows") != 0: probs.append("%s %s: %s rows" % (nm, k, r.get("rows")))
    emit("access, fail closed: a token without cubeCloud, with groups that is not a list, or without groups gets no rows and no error, on both views (load and cubesql)", probs)
    # G1 B1: every aggregate of a masked measure gives null, an error or no rows, never a value; G1 S1: a statement
    # that names no member gives an error, no rows or nulls, never a value (a count, a constant per row).
    for i in B1_IDS:
        name = IDS[i][0]
        for m in MASKED:
            probs = []
            for fn in B1_FUNS:
                rs, rh = res.get("b1:%d:%s:%s:select" % (i, m, fn)) or {}, res.get("b1:%d:%s:%s:having" % (i, m, fn)) or {}
                for where, r in (("SELECT", rs), ("HAVING", rh)):
                    if not r:
                        probs.append("%s in %s: no answer" % (fn, where)); continue
                    if r.get("error"):
                        why = refusal_problem(r, B1_REFUSALS)
                        if why: probs.append("%s in %s: %s" % (fn, where, why))
                    elif where == "SELECT" and (r.get("cols") or {}).get("v", {}).get("values"):
                        probs.append("%s in SELECT: %d value(s)" % (fn, r["cols"]["v"]["values"]))
                    elif where == "HAVING" and r.get("rows"):
                        probs.append("%s in HAVING: %d row(s)" % (fn, r["rows"]))
            emit("access, B1: %s: AVG, MIN, MAX, COUNT(DISTINCT) and SUM(...) FILTER (...) of %s, in SELECT and in HAVING, give null, a refusal or no rows (cubesql)" % (name, m), probs)
    for i in B1_IDS:
        probs = []
        want = {"own": [A], "all": countries, "none": []}[IDS[i][2]]
        own_orders = sum(truth[c][2] for c in want)
        for view in ("sales", "orders_overview"):
            for j, stmt in enumerate(s1_statements(view)):
                r = res.get("s1:%d:%s:%d" % (i, view, j)) or {}
                if not r:
                    probs.append("%s: no answer" % stmt); continue
                if r.get("error"):
                    why = refusal_problem(r, ("memberless",))
                    if why: probs.append("%s: %s" % (stmt, why))
                    continue
                if not any(c.get("values") for c in (r.get("cols") or {}).values()):
                    continue
                # On orders_overview cubesql reads these as the measure count, a member of the view, so the row
                # filter applies: the person own order count is the one value allowed.
                v = (r.get("cols") or {}).get("v", {})
                if view == "orders_overview" and r.get("rows") == 1 and v.get("values") == 1 and v.get("sum") == own_orders:
                    continue
                probs.append("%s: %d row(s) with a value" % (stmt, r.get("rows", 0)))
        emit("access, S1: %s: SUM(1), COUNT(1) and COUNT(*) on each view give the hook\x27s refusal, nulls or the person own count (cubesql)" % IDS[i][0], probs)
    # G1 pass 2 S1 (D-1.4-e): a join with cost in its condition gives a refusal, never rows, for each identity that
    # may not read cost: the hook\x27s join or masked text, or cubesql\x27s two for a join it cannot send to Cube.
    for i in B1_IDS:
        probs = []
        for label in JOIN_COST:
            why = refusal_problem(res.get("join:%d:%s" % (i, label)) or {}, JOIN_REFUSALS)
            if why: probs.append("%s: %s" % (label, why))
        emit("access, join: %s: sales joined to a grouped subquery with cost in the join condition (inner and left, alone and beside country) gives a refusal, never rows (cubesql)" % IDS[i][0], probs)
    # The pass-through: a join on country (named by the query) answers country A alone with its revenue, for finance +
    # country A and country A.
    probs = []
    rev_a = truth[A][0]
    for i in (0, 1):
        r = res.get("join-key:%d" % i) or {}
        cols = r.get("cols") or {}
        if r.get("error") or r.get("rows") != 1:
            probs.append("%s: %s" % (IDS[i][0], r.get("error") or "%s rows" % r.get("rows")))
        elif cols.get("country", {}).get("distinct") != [A] or not near(cols.get("r", {}).get("sum"), rev_a):
            probs.append("%s: not country A with the database revenue of country A" % IDS[i][0])
    emit("access, join pass-through: a join on country to a grouped subquery answers country A with its revenue (finance + country A, country A; cubesql)", probs)
    r = res.get("b1-finance") or {}
    cols = r.get("cols") or {}
    lo, hi = truth[A][4], truth[A][5]
    probs = []
    if r.get("error") or r.get("rows") != 1:
        probs.append("answer: %s" % (r.get("error") or "%s rows" % r.get("rows")))
    elif lo is None or not near(cols.get("v", {}).get("sum"), lo, 0.005) or not near(cols.get("w", {}).get("sum"), hi, 0.005) or not cols.get("x", {}).get("values"):
        probs.append("MIN, MAX or AVG of cost is not the database value of country A")
    emit("access, B1 pass-through: finance + country A gets the true MIN, MAX and AVG of cost through cubesql (the hook refuses only what is masked)", probs)
    probs = []
    views = [v["name"] for v in (res.get("meta-all") or {}).get("views") or []]
    if not views: probs.append("meta listed no view: %s" % ((res.get("meta-all") or {}).get("error") or "none"))
    for v in views:
        r = res.get("rule6:" + v) or {}
        if r.get("error"): probs.append("%s: error %s" % (v, r["error"])); continue
        vals = sum(c["values"] for c in (r.get("cols") or {}).values())
        if r.get("rows") not in (0,) and vals: probs.append("%s: %s rows with values" % (v, r.get("rows")))
    emit("access, rule 6: every view meta lists (%s) carries a policy: no group and no country gets no rows" % (", ".join(sorted(views)) or "none"), probs)
    return lines
# merged(text): the answers of every batch (one JSON object per line), merged; an object holding only "error", a line
# that is not JSON or not an object, is a batch that failed as a whole. Any failed batch is kept under "error", also
# when other batches answered (G1 pass 2 of package 2, a note): the judge then fails every check as broken, since a
# missing answer could otherwise pass where a check allows null, no rows or an error.
def merged(text):
    out, errors = {}, []
    for line in text.splitlines():
        if not line.strip():
            continue
        try:
            d = json.loads(line)
        except ValueError:
            errors.append("the answers were not JSON"); continue
        if not isinstance(d, dict) or "error" in d:
            errors.append(str(d.get("error") if isinstance(d, dict) else "not an object")); continue
        out.update(d)
    if errors:
        out["error"] = "; ".join(errors)[:300]
    return out
# broken_reason(res): why the merged answers cannot be judged ("" when they can): no answer at all, or an "error" key,
# whatever its text, an empty one included (carried note 5 of G1 pass 3 of package 2: the key, not its text, marks a
# failed batch).
def broken_reason(res):
    if not res: return "no answer"
    if "error" in res: return "a batch of requests failed, so an answer is missing: %s" % (res["error"] or "(an empty error text)")
    return ""
# selftest(): the refusal matcher, merged() and the judge of the B1, S1 and join checks on canned answers (verify.sh
# --self-test); prints one line per assertion that fails, then "selftest <passed> <failed>".
def selftest():
    passed, failed = 0, []
    def expect(what, cond):
        nonlocal passed
        if cond: passed += 1
        else: failed.append(what)
    wrap = lambda text: {"status": 500, "error": "Internal Error: Error: " + text}
    for k, text in REFUSALS.items():
        expect("matcher: the %s text is a refusal of its own kind" % k, refusal_problem(wrap(text), (k,)) is None)
    others = ["still waiting after 60 tries", "unreadable: TimeoutError", "Not signed in", "Forbidden",
              "Internal Error: Error: something else", "the answers were not JSON"]
    for e in others:
        expect("matcher: %s is not a refusal" % e, refusal_problem({"error": e}, tuple(REFUSALS)) is not None)
    expect("matcher: the masked text is not a join refusal", refusal_problem(wrap(REFUSALS["masked"]), ("join", "memberless")) is not None)
    expect("matcher: no answer is not a refusal", refusal_problem({}, tuple(REFUSALS)) == "no answer")
    expect("matcher: rows are not a refusal", refusal_problem({"rows": 0}, tuple(REFUSALS)) == "not an error")
    m = merged(json.dumps({"k1": {"rows": 1}}) + "\n" + json.dumps({"error": "unreadable: docker exec failed"}))
    expect("merged: a failed batch beside an answered one is kept as an error", bool(m.get("error")) and "k1" in m)
    m = merged(json.dumps({"k1": {"rows": 1}}) + "\nnot json\n")
    expect("merged: a line that is not JSON is kept as an error", bool(m.get("error")))
    m = merged(json.dumps({"k1": {"rows": 1}}) + "\n" + json.dumps({"k2": {"rows": 2}}))
    expect("merged: two answered batches give no error", "error" not in m and set(m) == {"k1", "k2"})
    # Carried note 5: a failed batch whose error text is empty still marks the answers broken.
    m = merged(json.dumps({"k1": {"rows": 1}}) + "\n" + json.dumps({"error": ""}))
    expect("broken: a failed batch with an empty error text marks the answers broken", broken_reason(m) != "")
    expect("broken: no answer marks the answers broken", broken_reason(merged("")) != "")
    expect("broken: answered batches are not broken", broken_reason(merged(json.dumps({"k1": {"rows": 1}}))) == "")
    # One list of refusal texts: each text here is in the matrix\x27s shared module (the same texts for the same kinds).
    lib = os.environ.get("ACCESS_LIB_TEXT", "")
    expect("texts: tests/api/access-lib.mjs could be read", bool(lib))
    for k, text in REFUSALS.items():
        expect("texts: the %s text is the one tests/api/access-lib.mjs names" % k, bool(lib) and ("%s: %s" % (k, json.dumps(text)) in lib or "%s: \x27%s\x27" % (k, text) in lib))
    truth = {A: (100.0, 40.0, 10, 5, 1.0, 9.0), B: (200.0, 80.0, 20, 6, 1.0, 9.0)}
    def lines_of(res):
        return {l.split("\t")[1]: l.split("\t")[0] for l in judge(res, truth, "")}
    def pick(lines, prefix): return [v for k, v in lines.items() if k.startswith(prefix)]
    good = {}
    for i in B1_IDS:
        for mm in MASKED:
            for fn in B1_FUNS:
                good["b1:%d:%s:%s:select" % (i, mm, fn)] = wrap(REFUSALS["masked"])
                good["b1:%d:%s:%s:having" % (i, mm, fn)] = {"rows": 0, "cols": {}}
        for view in ("sales", "orders_overview"):
            for j in range(3): good["s1:%d:%s:%d" % (i, view, j)] = wrap(REFUSALS["memberless"])
        for label, k in zip(JOIN_COST, JOIN_REFUSALS): good["join:%d:%s" % (i, label)] = wrap(REFUSALS[k])
    for i in (0, 1): good["join-key:%d" % i] = {"rows": 1, "cols": {"r": {"sum": 100.0, "values": 1, "nulls": 0}, "country": {"distinct": [A], "values": 1, "nulls": 0, "sum": 0}}}
    l = lines_of(good)
    for prefix, n in (("access, B1:", 9), ("access, S1:", 3), ("access, join:", 3), ("access, join pass-through:", 1)):
        expect("judge: %s all ok on refusals" % prefix, pick(l, prefix) == ["ok"] * n)
    for key, bad, prefix in (("b1:1:cost:AVG:select", {"error": "still waiting after 60 tries"}, "access, B1: country A without finance: AVG, MIN, MAX, COUNT(DISTINCT) and SUM(...) FILTER (...) of cost,"),
                             ("b1:2:cost:MAX:having", {"error": "Forbidden"}, "access, B1: all-countries without finance: AVG, MIN, MAX, COUNT(DISTINCT) and SUM(...) FILTER (...) of cost,"),
                             ("s1:5:sales:0", {"error": "unreadable: TimeoutError"}, "access, S1: no group and no country"),
                             ("join:1:left, cost alone", {"rows": 0, "cols": {}}, "access, join: country A without finance"),
                             ("join:2:inner, country and cost", wrap(REFUSALS["memberless"]), "access, join: all-countries without finance"),
                             ("join:5:left, country and cost", {"error": "still waiting after 60 tries"}, "access, join: no group and no country"),
                             ("join-key:1", {"rows": 1, "cols": {"r": {"sum": 50.0, "values": 1, "nulls": 0}, "country": {"distinct": [A]}}}, "access, join pass-through:")):
        res = dict(good); res[key] = bad
        expect("judge: %s fails its check" % key, pick(lines_of(res), prefix) == ["bad"])
        res = dict(good); del res[key]
        expect("judge: %s missing fails its check" % key, pick(lines_of(res), prefix) == ["bad"])
    for f in failed: print("FAIL " + f)
    print("selftest %d %d" % (passed, len(failed)))
mode = sys.argv[1]
if mode == "selftest":
    selftest()
elif mode == "requests":
    # In batches of 60, one base64 line each: each batch goes to the platform container in one environment variable,
    # which must stay well under the 128 KiB a single variable may hold.
    reqs = requests()
    for i in range(0, len(reqs), 60):
        print(base64.b64encode(json.dumps(reqs[i:i + 60]).encode()).decode())
elif mode == "rule6":
    print(base64.b64encode(json.dumps(rule6_requests(merged(sys.stdin.read()))).encode()).decode())
else:
    truth, broken = {}, ""
    try:
        for line in os.environ.get("ACCESS_TRUTH", "").splitlines():
            c, r, k, n, rr, lo, hi = line.split("|"); truth[c] = (float(r), float(k), int(n), int(rr), float(lo), float(hi))
    except ValueError:
        truth = {}
    if A not in truth or B not in truth:
        broken = "the database sums of the sample data could not be read (or lack country A or B)"
    res = merged(sys.stdin.read())
    broken = broken or broken_reason(res)
    for l in judge(res, truth, broken): print(l)
'
# access_inside <base64 requests>: ACCESS_JS in <prefix>-platform; prints its JSON (or an error object).
access_inside() {
  printf '%s' "$ACCESS_JS" | CUBEBI_VERIFY_REQUESTS="$1" docker exec -i -e CUBEBI_VERIFY_REQUESTS "$P-platform" node - 2>/dev/null ||
    echo '{"error":"unreadable: docker exec in the platform container failed"}'
}
# qlog_sql <statement>: one read of bi_app's query log through psql in <prefix>-db (as the other reads of bi_app here).
qlog_sql() { docker exec "$P-db" psql -X -U cubebi_ops -d bi_app -Atc "$1" 2>/dev/null; }

# ---- No superuser session on bi_app, and its read role cubebi_ops (plan 1.1 package 11, task 1.1.9, ADR 0038) --------
# bi_app_session_problems <folder of a tree>: one line "<file>:<line> <why>" for each session on the database bi_app that
# runs as the superuser, or that cannot be shown not to, or nothing. It reads scripts/, docs/runbooks/ and db/ (lines that
# are comments apart) and parses the arguments of every psql, pg_dump and pg_restore (also given by a path or in quotes),
# over continuation lines and quoted text; a shortened long option and a user given by position count too. What it cannot
# follow it refuses:
#   - a command as cubebi_admin, or as a user in a variable, must name one of the databases ALLOWED lists. A database in a
#     variable counts only inside the function that sets it from its own parameter; that function is followed to its calls,
#     through other functions as well. A parameter's or a variable's default must be an allowed database, and one set
#     through ${name:=...} is refused;
#   - a command without a user may not name bi_app, nor a database in a variable that cannot be followed, and takes no
#     PGUSER, PGDATABASE, PGSERVICE or --env-file on its line. In db/ the environment makes it the superuser, so there
#     every command not run with -U bi_app must name an allowed database;
#   - never: pg_dumpall, \c and \connect, a connection string, pg_restore --create as cubebi_admin (each can open bi_app
#     without -d naming it).
# It reads text, one file at a time, so it does not find: a command, an option or a name put together from pieces at run
# time; a client whose name is in a variable or comes from a substitution; PGUSER, PGDATABASE or PGSERVICE set or exported
# on an earlier line; a helper sourced from another file and called with bi_app there; a function that sets a variable of
# the function that called it; a variable of ALLOWED that gets bi_app from another variable or a command; statements that
# reach psql from elsewhere: a file from outside these folders (-f or <), or a pipe, such as a dump made with --create,
# which holds its own change to bi_app; dblink inside a statement; another client than these four (vacuumdb, a driver); a
# session typed by hand.
bi_app_session_problems() {
  python3 -I - "$1" <<'PY'
import os, re, sys
ADMIN = {"cubebi_admin", "$POSTGRES_USER", "${POSTGRES_USER}"}
# Databases a cubebi_admin session may name (ADR 0038): not bi_app, and no variable but these.
ALLOWED = re.compile(r"postgres|warehouse|keycloak|\$saved|\$SCRATCH_DB|\$SCRATCH_KC|\$HANDMADE_KC|\$first_saved|migtest_\w+")
VARIABLES = "saved|SCRATCH_DB|SCRATCH_KC|HANDMADE_KC|first_saved"  # the variables of ALLOWED
TOOL = re.compile(r"""(?<![\w./$}-])(["']?)(?:[\w.${}-]*/)*(psql|pg_dump(?:all)?|pg_restore)\1(?=[\s<>;|&)"'`]|\\\n|$)""")
VALUE = {"psql": "cdfFhLopPRTUv", "pg_dump": "deEfFhjnNpStTUZ", "pg_restore": "dfFhIjLnNpPStTU"}
LONG = {  # the long options that take a value; a tool also accepts each one shortened
    "psql": "command dbname field-separator file host log-file output port pset record-separator set table-attr username variable",
    "pg_dump": "compress dbname encoding exclude-schema exclude-table exclude-table-and-children exclude-table-data "
               "exclude-table-data-and-children extension extra-float-digits file format host include-foreign-data jobs "
               "lock-wait-timeout port restrict-key role rows-per-insert schema section snapshot superuser table "
               "table-and-children username",
    "pg_restore": "dbname exclude-schema file format function host index jobs port restrict-key role schema section superuser "
                  "table trigger use-list username"}
DEF = re.compile(r"(?<![\w$./-])(?:function[ \t]+([\w-]+)(?:[ \t]*\([ \t]*\))?|([\w-]+)[ \t]*\([ \t]*\))\s*[{(]")


def substitution(s, i):  # s[i:] starts with "$(": the index after its closing parenthesis
    depth, i = 1, i + 2
    while i < len(s) and depth:
        c = s[i]
        if c == "\\": i += 1
        elif c == "'": i = s.find("'", i + 1) if s.find("'", i + 1) >= 0 else len(s)
        elif c == '"': i = quoted(s, i)[1] - 1
        elif c == "(": depth += 1
        elif c == ")": depth -= 1
        i += 1
    return i


def quoted(s, i):  # s[i] is a double quote: the text inside, and the index after the closing one
    j = i + 1
    while j < len(s) and s[j] != '"':
        if s[j] == "\\": j += 2
        elif s.startswith("$(", j): j = substitution(s, j)
        else: j += 1
    return s[i + 1:j], j + 1


def words(s, i):
    """The arguments of the command whose name ends at s[i], up to its end; redirections are left out. A quote inside a
    word starts a new word (but after name=), so a command written inside a string is read as well."""
    out, cur = [], ""
    def end():
        nonlocal cur
        if cur: out.append(cur)
        cur = ""
    while i < len(s):
        c = s[i]
        if s.startswith("\\\n", i): end(); i += 2
        elif c in " \t": end(); i += 1
        elif c in "\n;|&)`": break
        elif c in "<>":
            end()
            while i < len(s) and s[i] in "<>&-": i += 1
            while i < len(s) and s[i] in " \t": i += 1
            if s.startswith("(", i): i = substitution(s, i - 1)
            else:
                while i < len(s) and s[i] not in " \t\n;|)": i = quoted(s, i)[1] if s[i] == '"' else i + 1
        elif c in "'\"" and cur.endswith("="):  # name="value" is one word
            if c == '"': w, i = quoted(s, i)
            else: j = s.find("'", i + 1); j = len(s) if j < 0 else j; w, i = s[i + 1:j], j + 1
            cur += w; end()
        elif c == "'":
            end(); j = s.find("'", i + 1); j = len(s) if j < 0 else j
            out.append(s[i + 1:j]); i = j + 1
        elif c == '"': end(); w, i = quoted(s, i); out.append(w)
        elif s.startswith("$(", i): j = substitution(s, i); cur += s[i:j]; i = j
        elif c == "\\": cur += s[i + 1:i + 2]; i += 2
        else: cur += c; i += 1
    end()
    return out


def session(tool, args):
    """(user, database, create): the first two as the command names them, None for one it does not name; whether it has
    --create. A user given by position counts when it is the superuser or a variable; another word there may be prose."""
    user = db = None
    create, plain, i = False, [], 0
    while i < len(args):
        a = args[i]; i += 1
        if a == "--": plain += args[i:]; break
        m = re.fullmatch(r"--([^=]+)(?:=(.*))?", a, re.S)
        if m:
            name, v = m.groups()
            if "create".startswith(name): create = True
            if any(o.startswith(name) for o in LONG[tool].split()):
                if not v: v = args[i] if i < len(args) else ""; i += 1
                if "username".startswith(name): user = v
                elif "dbname".startswith(name): db = v
        elif a.startswith("-") and len(a) > 1:
            for k, letter in enumerate(a[1:], 2):
                if letter == "C": create = True
                if letter in VALUE[tool]:
                    v = a[k:]
                    if not v: v = args[i] if i < len(args) else ""; i += 1
                    if letter == "U": user = v
                    elif letter == "d": db = v
                    break
        else: plain.append(a)
    if tool != "pg_restore":
        if db is None and plain: db = plain.pop(0)
        if user is None: user = next((w for w in plain[:2] if w in ADMIN), None)
        if user is None and plain and plain[0].startswith("$"): user = plain[0]
    return user, db, create


def comment(s, at, sql=False):
    line = s[s.rfind("\n", 0, at) + 1:]
    return line.lstrip().startswith(("#", "--") if sql else "#")


def body_end(s, m):
    """Where the function that DEF matched ends: its closing brace when that stands on the same (logical) line, else the
    next line that starts with one at the definition's indentation; the line's end when there is none."""
    i, depth = m.end(), 1
    while i < len(s) and s[i] != "\n":
        c = s[i]
        if c == "\\": i += 2; continue
        if c == "'": j = s.find("'", i + 1); i = len(s) if j < 0 else j + 1; continue
        if c == '"': i = quoted(s, i)[1]; continue
        if s.startswith("$(", i): i = substitution(s, i); continue
        if c in "{(": depth += 1
        elif c in "})":
            depth -= 1
            if not depth: return i
        i += 1
    line = s[s.rfind("\n", 0, m.start()) + 1:m.start()]
    indent = re.match(r"[ \t]*", line)[0]
    j = re.compile(rf"\n{indent}[}})]").search(s, i)
    return j.start() if j else i


def problems(root):
    found, seen = [], 0
    for top in ("scripts", "docs/runbooks", "db"):
        n = 0
        for folder, _, names in sorted(os.walk(os.path.join(root, top))):
            for name in sorted(names):
                path = os.path.join(folder, name); n += 1
                s = open(path, encoding="utf-8").read(); rel = os.path.relpath(path, root); sql = name.endswith(".sql")
                def bad(at, why):
                    line = f"{rel}:{s.count(chr(10), 0, at) + 1} {why}"
                    if line not in found: found.append(line)
                defs = [(m.start(), body_end(s, m), m[1] or m[2]) for m in DEF.finditer(s) if not comment(s, m.start())]
                # (a function never reaches into the next one at the top level of the file)
                tops = [d[0] for d in defs if d[0] == 0 or s[d[0] - 1] == "\n"]
                defs = [(a, min([b] + [t for t in tops if t > a]), f) for a, b, f in defs]
                def parameters(db, at):
                    """[(function, number)] when db is a parameter of the function around s[at] ($1, ${2:-postgres}), or a
                    variable that this function sets from parameters or allowed names only; None when it cannot be shown."""
                    around = [d for d in defs if d[0] < at < d[1]]
                    v = re.fullmatch(r"\$(?:(\w+)|\{(\w+)(?::-(\w+))?\})", db or "")
                    if not around or not v or (v[3] and not ALLOWED.fullmatch(v[3])): return None
                    start, end, function = max(around)
                    v = v[1] or v[2]
                    shifted = lambda i: re.search(r"\b(shift|set)\b", s[start:i])
                    if v.isdigit(): return None if v == "0" or shifted(at) else [(function, int(v))]
                    if re.search(rf"\b(for|read|mapfile|readarray|printf|select)\b[^\n;]*(?<![\w$]){v}\b", s[start:end]): return None
                    out, sets = [], list(re.finditer(rf"(?<![\w$]){v}(\+?=|\[)", s[start:end]))
                    if not sets or start + sets[0].start() > at: return None
                    if re.search(rf"\$\{{{v}:?=", s[start:end]): return None  # ${v:=…} sets it as well
                    for a in sets:
                        value = re.compile(r"""(["']?)(?:\$(?:(\d)|\{(\d+)(?::-(\w+))?\})|(\w+))\1(?=[\s;)&|]|$)""").match(s, start + a.end())
                        if a[1] != "=" or not value: return None
                        for literal in (value[4], value[5]):
                            if literal and not ALLOWED.fullmatch(literal): return None
                        number = value[2] or value[3]
                        if number and (number == "0" or value[1] == "'" or shifted(start + a.start())): return None
                        if number: out.append((function, int(number)))
                    return out
                for m in re.finditer(r"\\c(?:onnect)?(?=[ \t])", s):
                    if not comment(s, m.start(), sql): bad(m.start(), "a change of the database inside a session")
                for m in re.finditer(rf"(?<![\w$])({VARIABLES}):?=[\"']?bi_app\b", s):
                    if not comment(s, m.start(), sql): bad(m.start(), f"${m[1]}, which may be a superuser's database, set to bi_app")
                helpers = {}
                for m in TOOL.finditer(s):
                    if comment(s, m.start(), sql): continue
                    # (a quote right after the name closes the string the command stands in)
                    tool, args = m[2], [] if s[m.end():m.end() + 1] in ("'", '"') else words(s, m.end())
                    if tool.endswith("all"): bad(m.start(), "pg_dumpall, which opens every database"); continue
                    user, db, create = session(tool, args)
                    seen += 1
                    if top == "db":
                        if user == "bi_app": continue
                        who = "without -U bi_app"
                    elif user is None: who = "with no user"
                    elif user in ADMIN or user.startswith("$"): who = "as cubebi_admin"
                    else: continue
                    if user is None and top != "db":
                        a = s.rfind("\n", 0, m.start())
                        while a > 0 and s[a - 1] == "\\": a = s.rfind("\n", 0, a)  # (from the start of a continued line)
                        if re.search(r"\bPG(USER|DATABASE|SERVICE)\b|--env-file\b", s[a + 1:m.start()]):
                            bad(m.start(), f"{tool} with its user or database in the environment"); continue
                    elif tool == "pg_restore" and create:
                        bad(m.start(), f"{tool} --create {who}, which opens the database the dump names"); continue
                    if db == "bi_app": bad(m.start(), f"{tool} {who} on bi_app"); continue
                    if db and re.search(r"=|://", db): bad(m.start(), f"{tool} {who} with a connection string"); continue
                    if db is not None and ALLOWED.fullmatch(db): continue
                    if user is None and top != "db" and not (db or "").startswith("$"): continue
                    p = parameters(db, m.start())
                    if p is None: bad(m.start(), f"{tool} {who} on a database it does not show to be another than bi_app"); continue
                    for one in p: helpers[one] = True
                # The calls of each helper; a function that hands its own parameter on is a helper as well.
                queue = list(helpers)
                while queue:
                    helper, k = queue.pop()
                    for m in re.finditer(rf"(?<![\w./$-])([\"']?){re.escape(helper)}\1(?=[ \t]|\\\n)(?![ \t]*\([ \t]*\))", s):
                        if comment(s, m.start(), sql): continue
                        args = words(s, m.end())
                        db = args[k - 1] if len(args) >= k else ""
                        if any(re.fullmatch(r"(-\w*d|--d\w*=)?bi_app", a) for a in args):
                            bad(m.start(), f"{helper}, a helper that may run as cubebi_admin, on bi_app"); continue
                        unshown = f"{helper}, a helper that may run as cubebi_admin, on a database it does not show to be another than bi_app"
                        if any(re.search(r"\$\{?[@*]", a) for a in args[:k]): bad(m.start(), unshown); continue
                        if re.search(r"=.*bi_app|://", db) and " " not in db: bad(m.start(), unshown); continue
                        if not db.startswith("$") or ALLOWED.fullmatch(db): continue
                        p = parameters(db, m.start())
                        if p is None: bad(m.start(), unshown); continue
                        for one in p:
                            if one not in helpers: helpers[one] = True; queue.append(one)
        if not n: found.append(f"{top}/ holds no file")
    if not seen: found.append("no database session was found at all, so nothing was checked")
    return found


print("\n".join(problems(sys.argv[1])))
PY
}
SS_C="no psql, pg_dump or pg_restore in scripts/, docs/runbooks/ and db/ opens bi_app as cubebi_admin; in db/ each names bi_app as its user"
# bi_app_session_check <folder of a tree>
bi_app_session_check() {
  local out
  out="$(bi_app_session_problems "$1" 2>&1)" || out="the scan failed: $(printf '%s' "$out" | tail -n 1)"
  if [ -z "$out" ]; then ok "$SS_C"; else bad "$SS_C" "$(printf '%s\n' "$out" | paste -sd';' - | sed 's/;/; /g')"; fi
}
# ops_role_bi_app: what cubebi_ops may do in bi_app, asked of the catalogue as cubebi_ops; no write is attempted. With a
# search path of pg_catalog, as audit_log_readout, so nothing bi_app creates in public answers for it. One view is left
# out: pg_catalog.pg_settings, on which every Postgres gives PUBLIC UPDATE (it sets the session's own settings, no row).
# has_sequence_privilege fails on anything but a sequence, so it stands in a CASE: a WHERE gives no order.
ops_role_bi_app() {
  docker exec -e PGOPTIONS='-c search_path=pg_catalog' "$P-db" psql -X -U cubebi_ops -d bi_app -v ON_ERROR_STOP=1 -Atc "select
    'writable relations ' || (select count(*) from pg_class where relkind in ('r', 'p', 'v', 'm', 'f') and oid <> 'pg_catalog.pg_settings'::regclass
        and (has_table_privilege('cubebi_ops', oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          or has_any_column_privilege('cubebi_ops', oid, 'INSERT, UPDATE, REFERENCES'))) ||
    ', writable sequences ' || (select count(*) from pg_class where case when relkind = 'S' then has_sequence_privilege('cubebi_ops', oid, 'USAGE, UPDATE') else false end) ||
    ', in public ' || (select case when count(*) filter (where relkind = 'S') > 0 and count(*) filter (where relkind <> 'S') > 0 then 'tables and sequences' else 'too little' end
          || ', unreadable ' || count(*) filter (where not case when relkind = 'S' then has_sequence_privilege('cubebi_ops', oid, 'SELECT') else has_table_privilege('cubebi_ops', oid, 'SELECT') end)
        from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'v', 'm', 'f', 'S')) ||
    ', schemas to create in ' || (select count(*) from pg_namespace where has_schema_privilege('cubebi_ops', oid, 'CREATE')) ||
    ', create or temp on the database ' || has_database_privilege('cubebi_ops', current_database(), 'CREATE, TEMP')::text ||
    ', a real read ' || (select case when count(*) > 0 then 'answers' else 'is empty' end from public.schema_migrations)" 2>&1
}
OPS_BI_APP="writable relations 0, writable sequences 0, in public tables and sequences, unreadable 0, schemas to create in 0, create or temp on the database false, a real read answers"
# ops_role_shared: the role itself, from the shared catalogues (cubebi_admin on postgres: pg_authid is the superuser's).
ops_role_shared() {
  docker exec "$P-db" psql -X -U cubebi_admin -d postgres -v ON_ERROR_STOP=1 -Atc "select
    'login ' || rolcanlogin || ', super ' || rolsuper || ', createdb ' || rolcreatedb || ', createrole ' || rolcreaterole ||
    ', inherit ' || rolinherit || ', replication ' || rolreplication || ', bypassrls ' || rolbypassrls ||
    ', no password ' || (rolpassword is null) || ', memberships ' || (select count(*) from pg_auth_members m where a.oid in (m.roleid, m.member)) ||
    ', owns ' || (select count(*) from pg_shdepend where refclassid = 'pg_authid'::regclass and refobjid = a.oid and deptype = 'o') ||
    ', connect to warehouse ' || has_database_privilege(a.oid, 'warehouse', 'CONNECT') || ', to keycloak ' || has_database_privilege(a.oid, 'keycloak', 'CONNECT')
    from pg_authid a where rolname = 'cubebi_ops'" 2>&1
}
OPS_SHARED="login true, super false, createdb false, createrole false, inherit false, replication false, bypassrls false, no password true, memberships 0, owns 0, connect to warehouse false, to keycloak false"
OPS_C="cubebi_ops reads every table and sequence of bi_app and can write none, has LOGIN and no password, owns nothing, and is refused over the network"
# ops_role_check: one check. An error of a probe is a failure of the check, never read as a refusal.
ops_role_check() {
  local wrong="" got
  got="$(ops_role_bi_app)" || got="the probe failed: $got"
  [ "$got" = "$OPS_BI_APP" ] || wrong+=" in bi_app: $got;"
  got="$(ops_role_shared)" || got="the probe failed: $got"
  [ "$got" = "$OPS_SHARED" ] || wrong+=" the role: ${got:-it does not exist};"
  # Through the network name db, as the published port: inside the container the image trusts 127.0.0.1 and the socket.
  got="$(PGPASSWORD=made-up-by-verify docker exec -e PGPASSWORD "$P-db" psql -X -h db -U cubebi_ops -d bi_app -Atc 'select 1' 2>&1)"
  case "$got" in *'password authentication failed for user "cubebi_ops"'*) ;; *) wrong+=" over the network: $got;" ;; esac
  if [ -z "$wrong" ]; then ok "$OPS_C"; else bad "$OPS_C" "$(printf '%s' "$wrong" | tr '\n' ' ')"; fi
}

# ---- The listeners at the app's and the admin port (plan 1.3 package 0, D-1.3-i) ------------------------------------
# read_sockets: the host's listening TCP sockets as `ss -Hltn` prints them (State, Recv-Q, Send-Q, Local
# Address:Port, Peer Address:Port), read from the kernel; no file, no request. Exit 127 when ss is missing.
read_sockets() { command -v ss >/dev/null 2>&1 || return 127; ss -Hltn 2>/dev/null; }
# socket_problems <listing> <app port> <admin port>: prints what is wrong, or nothing. Each line's local address is
# split at its last ':'; a listener at either port whose address is anything but exactly 127.0.0.1 is named (address
# and port, never a process); a line that is not five fields, an empty listing, and no 127.0.0.1 listener at either
# port (the positive control) are problems too.
socket_problems() {
  printf '%s\n' "$1" | awk -v app="$2" -v adm="$3" '
    /^[ \t]*$/ { next }
    { lines++ }
    NF != 5 { out = out "; a line that is not five fields: " $0; next }
    {
      if (!match($4, /:[^:]*$/)) { out = out "; a local address without a port: " $4; next }
      addr = substr($4, 1, RSTART - 1); port = substr($4, RSTART + 1)
      if (port != app "" && port != adm "") next   # compared as text: 018450 is not 18450
      if (addr == "127.0.0.1") seen[port] = 1
      else out = out "; " addr ":" port " listens (only 127.0.0.1 may)"
    }
    END {
      if (!lines) { print "the listing is empty"; exit }
      if (!seen[app]) out = out "; no listener at 127.0.0.1:" app " (the proxy'"'"'s app port: is it running?)"
      if (!seen[adm]) out = out "; no listener at 127.0.0.1:" adm " (the proxy'"'"'s admin port: is it running?)"
      sub(/^; /, "", out); if (out != "") print out
    }'
}
# socket_check: the check itself, for the ports of CUBEBI_URL and CUBEBI_ADMIN_URL (on a copy the copy's ports).
socket_check() {
  local label="nothing but 127.0.0.1 listens at the app's port $B_PORT or the admin port $A_PORT (ss -Hltn; with both present)"
  local listing rc=0 p
  listing="$(read_sockets)" || rc=$?
  if [ "$rc" -eq 127 ]; then bad "$label" "ss is not installed, so the listeners could not be read"; return; fi
  if [ "$rc" -ne 0 ]; then bad "$label" "ss -Hltn failed (exit $rc), so the listeners could not be read"; return; fi
  p="$(socket_problems "$listing" "$B_PORT" "$A_PORT")"
  if [ -z "$p" ]; then ok "$label"; else bad "$label" "$p"; fi
}

# The made-up session cookies of the GET /api/me check (G1 of package 2, S1). Each is exactly 43 base64url characters,
# the only shape sessionCookieValue (platform/src/cookies.ts) accepts, so a request with one of them reaches the
# session lookup and is refused there (no row), not for its shape; two different ones are the two-cookie case. The
# self-test (case 16) pins the length and the alphabet.
ME_MADE_UP_1="verify-sh-made-up-session-cookie-one-012345"
ME_MADE_UP_2="verify-sh-made-up-session-cookie-two-678901"

# --self-test: drives load_retry and the two checks above with a stubbed fetch_load (canned answers) and, except in
# the last case, a simulated clock (sleep and each request move SECONDS forward instead of waiting). No stack needed.
self_test() {
  local st_pass=0 st_fail=0 elapsed t0 w0 good_month good_cat cw='{"error":"Continue wait"}'
  expect() { if [ "$2" = "$3" ]; then printf '  PASS  %s\n' "$1"; st_pass=$((st_pass + 1));
             else printf '  FAIL  %s (wanted %s, got %s)\n' "$1" "$2" "$3"; st_fail=$((st_fail + 1)); fi; }
  STUB_WAITS=0; STUB_ANSWER=""; STUB_SECS=0; STUB_CALLS=0
  fetch_load() {
    STUB_CALLS=$((STUB_CALLS + 1)); SECONDS=$((SECONDS + STUB_SECS))
    if [ "$STUB_CALLS" -le "$STUB_WAITS" ]; then FETCHED=$cw; else FETCHED=$STUB_ANSWER; fi
  }
  fake_sleep() { SECONDS=$((SECONDS + ${1%.*})); }
  # run_case <waits> <answer> <seconds per request> <check...>: runs load_retry, then the check on its answer, with
  # this script's pass/fail counters reset; sets elapsed, and prints the check's own lines indented.
  run_case() {
    STUB_WAITS="$1"; STUB_ANSWER="$2"; STUB_SECS="$3"; STUB_CALLS=0; shift 3
    pass=0; fail=0; t0=$SECONDS
    load_retry "$MQ"; elapsed=$((SECONDS - t0))
    "$@" "$LOAD_ANSWER" "${TOTAL:-}" | sed 's/^/      /'
    "$@" "$LOAD_ANSWER" "${TOTAL:-}" >/dev/null   # again in this shell, for the counters
  }
  good_month='{"data":[{"sales.revenue":"10.005"},{"sales.revenue":"20"}],"usedPreAggregations":{"prod_pre_aggregations.line_items_revenue_by_day":{}}}'
  good_cat='{"data":[{"a":1},{"a":2},{"a":3},{"a":4},{"a":5},{"a":6},{"a":7},{"a":8}],"usedPreAggregations":{"prod_pre_aggregations.line_items_revenue_by_day":{}}}'
  TOTAL=30.01

  sleep() { fake_sleep "$@"; }
  echo "Case 1: Cube always answers \"Continue wait\" (simulated clock, requests of 1 s)"
  run_case 1000000 "" 1 check_month
  expect "the month check fails" "0/1" "$pass/$fail"
  expect "the retry stopped within RETRY_LIMIT + 30 s ($elapsed s)" yes "$([ "$elapsed" -le $((RETRY_LIMIT + 30)) ] && echo yes || echo no)"
  expect "it retried more than once ($STUB_CALLS requests)" yes "$([ "$STUB_CALLS" -gt 1 ] && echo yes || echo no)"
  expect "the failure says it was still \"Continue wait\"" yes \
    "$(check_month "$LOAD_ANSWER" "$TOTAL" | grep -qF 'still answered "Continue wait"' && echo yes || echo no)"
  echo "Case 2: the same, each request taking 29 s (the worst case under the 30 s cut-off)"
  run_case 1000000 "" 29 check_month
  expect "the month check fails" "0/1" "$pass/$fail"
  expect "the retry stopped within RETRY_LIMIT + 30 s ($elapsed s)" yes "$([ "$elapsed" -le $((RETRY_LIMIT + 30)) ] && echo yes || echo no)"
  echo "Case 3: the category query, always \"Continue wait\""
  run_case 1000000 "" 1 check_category
  expect "both category checks fail" "0/2" "$pass/$fail"
  echo "Case 4: \"Continue wait\" twice, then the right answer"
  run_case 2 "$good_month" 1 check_month
  expect "the month check passes after the retry" "1/0" "$pass/$fail"
  expect "three requests were sent" 3 "$STUB_CALLS"
  run_case 2 "$good_cat" 1 check_category
  expect "both category checks pass after the retry" "2/0" "$pass/$fail"
  echo "Case 5: no check is loosened"
  TOTAL=30.02; run_case 2 "$good_month" 1 check_month; TOTAL=30.01
  expect "rows one cent off the database total still fail" "0/1" "$pass/$fail"
  run_case 0 "${good_cat/line_items_revenue_by_day/other_rollup}" 1 check_category
  expect "an answer from another rollup still fails" "1/1" "$pass/$fail"
  run_case 0 '{"error":"No pre-aggregation partitions were built yet"}' 1 check_month
  expect "an error answer is not retried and fails" "0/1" "$pass/$fail"
  expect "  ... after one request" 1 "$STUB_CALLS"
  unset -f sleep
  echo "Case 6: always \"Continue wait\", real clock and real sleep (takes about ${RETRY_LIMIT} s)"
  w0=$(date +%s)
  run_case 1000000 "" 0 check_month
  elapsed=$(( $(date +%s) - w0 ))
  expect "the month check fails" "0/1" "$pass/$fail"
  expect "it stopped within RETRY_LIMIT + 30 s of wall time ($elapsed s, $STUB_CALLS requests)" yes \
    "$([ "$elapsed" -le $((RETRY_LIMIT + 30)) ] && echo yes || echo no)"

  # Case 7: the env-file rule of the SQL protocol checks (plan 1.4 package 3: three refused sign-ins, of which only the
  # first reads the env file, for the old CUBEJS_SQL_PASSWORD), on made-up paths under a folder that does not exist
  # (realpath -m resolves them without touching the disk), and one real link every Linux process has (/proc/<pid>/exe,
  # which points at a file outside /proc/<pid>). db_dir (the working_dir label of <prefix>-db), env_value and docker are
  # stubbed; they report each call (and the password docker was handed, all made up here) on file descriptor 3, which
  # the case reads back, since the checks call them in subshells. No file is written, no container is asked and
  # nothing is sent.
  echo "Case 7: the env file for the old SQL password (made-up paths, stubbed docker, nothing written)"
  local root="/nonexistent-cubebi-verify-selftest-$$" out pws
  expect "the made-up folder does not exist" no "$([ -e "$root" ] && echo yes || echo no)"
  expect "/proc/$$/exe is a link to a file outside /proc/$$" yes \
    "$([ -L "/proc/$$/exe" ] && [ "$(dirname -- "$(realpath -m -- "/proc/$$/exe")")" != "/proc/$$" ] && echo yes || echo no)"
  STUB_DB_DIR=""; STUB_SIGNIN="refused 28P01"
  db_dir() { printf '%s' "$STUB_DB_DIR"; }
  env_value() {
    echo "@read" >&3
    case "$ENV_FILE" in
      "$root/copy/.env") echo made-up-copy-value ;;
      "$root/other/.env") echo made-up-other-value ;;
    esac
  }
  docker() {
    cat >/dev/null   # the sign-in script on stdin
    echo "@docker $*" >&3; echo "@pw ${PW-unset}" >&3
    echo "$STUB_SIGNIN"
  }
  # sql_case <prefix> <env file as given, or empty> <db folder label, or empty>: runs check_sql_protocol with the
  # counters reset; sets reads and calls (how often the env file was read and docker was called), pws (the passwords
  # docker was handed, in order), why (its first FAIL text), sent (its information line on the old login's password,
  # or nothing), shown (yes when a made-up env-file value appears in its printed lines) and refused (SQL_REFUSED).
  sql_case() {
    P="$1"; ENV_FILE="$2"; [ -z "$ENV_FILE" ] || ENV_FILE="$(realpath -m -- "$ENV_FILE")"; STUB_DB_DIR="$3"
    pass=0; fail=0
    out="$({ check_sql_protocol; echo "@counts $pass $fail $SQL_REFUSED"; } 3>&1)"
    why="$(printf '%s\n' "$out" | sed -n 's/^        //p' | head -1)"
    sent="$(printf '%s\n' "$out" | sed -n 's/^  ....  the old-login check sends //p' | head -1)"
    shown="$(printf '%s\n' "$out" | grep -v '^@' | grep -qE 'made-up-(copy|other)-value' && echo yes || echo no)"
    reads=$(printf '%s\n' "$out" | grep -c '^@read'); calls=$(printf '%s\n' "$out" | grep -c '^@docker')
    pws="$(printf '%s\n' "$out" | sed -n 's/^@pw //p' | paste -sd'|' -)"
    read -r _ pass fail refused < <(printf '%s\n' "$out" | grep '^@counts ')
    printf '      %s/%s checks passed/failed, %s read(s), %s docker call(s)%s\n' "$pass" "$fail" "$reads" "$calls" \
      "${why:+: $why}"
  }
  sql_case cubebi-rb "$root/copy/.env" "$root/copy"
  expect "a copy's own .env (in the folder of <prefix>-db) is used for the old password; the other two send made-up or empty ones" \
    "3/0 1 3 made-up-copy-value|verify-sh-made-up-sql-password|" "$pass/$fail $reads $calls $pws"
  expect "  ... an information line says the env file's password was sent, never showing it; three refusals counted" \
    "the env file's CUBEJS_SQL_PASSWORD (the value is not shown)|no|3" "$sent|$shown|$refused"
  sql_case cubebi-rb "$root/copy/sub/../.env" "$root/copy/"
  expect "  ... also written with .. and a trailing slash" "3/0 1 3" "$pass/$fail $reads $calls"
  sql_case cubebi-rb "$root/nokey/.env" "$root/nokey"
  expect "an env file without CUBEJS_SQL_PASSWORD (a new install): user cubebi gets a made-up password" \
    "3/0 1 3 verify-sh-made-up-sql-password|verify-sh-made-up-sql-password|" "$pass/$fail $reads $calls $pws"
  expect "  ... and the information line says a made-up password was sent" yes \
    "$(case "$sent" in "a made-up password: the env file $root/nokey/.env has no readable CUBEJS_SQL_PASSWORD") echo yes ;; *) echo no ;; esac)"
  sql_case cubebi-rb "$root/other/.env" "$root/copy"
  expect "an env file in another folder (such as the live .env) is refused, unread; only made-up and empty passwords are sent" \
    "2/1 0 2 verify-sh-made-up-sql-password|" "$pass/$fail $reads $calls $pws"
  expect "  ... and the failure says why" yes "$(case "$why" in *"is not in $root/copy"*) echo yes ;; *) echo no ;; esac)"
  expect "  ... with no information line about a password sent, and two refusals counted (the log check then expects two lines)" \
    "|no|2" "$sent|$shown|$refused"
  sql_case cubebi-rb "$root/copy/sub/.env" "$root/copy"
  expect "an env file in a subfolder of that folder is refused, unread" "2/1 0 2" "$pass/$fail $reads $calls"
  sql_case cubebi-rb "/proc/$$/exe" "/proc/$$"
  expect "a link in that folder to a file elsewhere is refused, unread" "2/1 0 2" "$pass/$fail $reads $calls"
  sql_case cubebi-rb "$root/copy/.env" ""
  expect "an unreadable working_dir label (no <prefix>-db) is refused, unread" "2/1 0 2" "$pass/$fail $reads $calls"
  sql_case cubebi-rb "" "$root/copy"
  expect "no env file for a copy: the first check fails, nothing read" "2/1 0 2" "$pass/$fail $reads $calls"
  sql_case cubebi "$root/other/.env" ""
  expect "the prefix cubebi is unchanged: its env file is used wherever it is" "3/0 1 3 made-up-other-value" \
    "$pass/$fail $reads $calls ${pws%%|*}"
  expect "  ... the information line names the env file's password, never its value" \
    "the env file's CUBEJS_SQL_PASSWORD (the value is not shown)|no" "$sent|$shown"
  sql_case cubebi "" ""
  expect "the prefix cubebi with no env file found (a missing .env): a made-up password, and the information line says so" \
    "3/0 a made-up password: the env file (none) has no readable CUBEJS_SQL_PASSWORD" "$pass/$fail $sent"
  STUB_SIGNIN="SIGNED IN"
  sql_case cubebi-rb "$root/copy/.env" "$root/copy"
  expect "a sign-in Cube accepts fails all three checks, and counts no refusal" "0/3 0" "$pass/$fail $refused"
  STUB_SIGNIN="unreadable: ECONNREFUSED"
  sql_case cubebi-rb "$root/copy/.env" "$root/copy"
  expect "an answer that cannot be read (nothing listens at cube:15432) fails all three, never passes as a refusal" "0/3 0" "$pass/$fail $refused"
  STUB_SIGNIN="refused 28000"
  sql_case cubebi-rb "$root/copy/.env" "$root/copy"
  expect "a refusal with another SQLSTATE fails all three, but is counted as a refusal (Cube did answer)" "0/3 3" "$pass/$fail $refused"
  # The log counts of the SQL protocol section (cube_log_count), on canned logs: Cube's own warning texts of 1.8.35
  # (api-gateway/dist/src/sql-server.js) with a made-up password, and the hook's refusal line; only a number comes back.
  docker() {
    case "$1" in
      inspect) echo "2026-12-12T00:00:00Z" ;;
      logs) printf '%s\n' "$STUB_LOG" ;;
    esac
  }
  STUB_LOG="Option sqlUser is required in production mode. Cube will use 'cube' as a default username.
Option sqlPassword is required in production mode. Cube has generated it as 'made-up-generated-0123'
{\"message\":\"Auth Error\",\"error\":\"Error: $HOOK_REFUSAL; use the REST API with a token\"}"
  expect "Cube's two default-check warnings are counted, and only a number is printed" 2 "$(cube_log_count x-cube "$GENERATED_PW")"
  expect "  ... the hook's refusal line is counted apart" 1 "$(cube_log_count x-cube "$HOOK_REFUSAL")"
  STUB_LOG="ready"
  expect "  ... a log without them counts 0" 0 "$(cube_log_count x-cube "$GENERATED_PW")"
  docker() { return 1; }
  expect "  ... an unreadable container gives no number (the check then fails as unreadable)" "" "$(cube_log_count x-cube "$GENERATED_PW")"
  # The environment check (sql_env_answer, G1 of package 3, S1): names only, with CUBEJS_PG_SQL_PORT as the positive
  # control; canned listings with made-up values, of which only the counts come back.
  local p_env_saved="$P"; P=x-env
  docker() { [ "$1" = inspect ] || return 1; printf '%s' "$STUB_ENV"; }
  STUB_ENV=$'PATH=/usr/bin\nCUBEJS_DB_TYPE=postgres\nCUBEJS_PG_SQL_PORT=15432\nCUBEJS_API_SECRET=made-up-api-secret\n'
  expect "the environment check: no SQL user settings, and the control read" "0 1" "$(sql_env_answer)"
  STUB_ENV=$'PATH=/usr/bin\nCUBEJS_PG_SQL_PORT=15432\nCUBEJS_SQL_USER=cubebi\nCUBEJS_SQL_PASSWORD=made-up-sql-password\nCUBEJS_SQL_SUPER_USER=x\n'
  expect "  ... each of CUBEJS_SQL_USER, CUBEJS_SQL_PASSWORD and CUBEJS_SQL_SUPER_USER is counted" "3 1" "$(sql_env_answer)"
  expect "  ... and no value is printed" no "$(sql_env_answer | grep -qE 'made-up|cubebi|15432' && echo yes || echo no)"
  STUB_ENV=$'PATH=/usr/bin\nCUBEJS_SQL_SUPER_USER=x\n'
  expect "  ... a listing without CUBEJS_PG_SQL_PORT fails (the control is missing)" "1 0" "$(sql_env_answer)"
  STUB_ENV=""
  expect "  ... an empty listing reads unreadable, never 0" unreadable "$(sql_env_answer)"
  STUB_ENV=$'\n\n'
  expect "  ... a listing of empty lines reads unreadable" unreadable "$(sql_env_answer)"
  docker() { return 1; }
  expect "  ... a docker that fails reads unreadable" unreadable "$(sql_env_answer)"
  unset -f docker; P="$p_env_saved"

  # Case 8: the one-shot migrate container and the schema version, on canned values (no stack needed).
  echo "Case 8: the migrate container's state and the schema version (canned values)"
  local state
  for state in "exited 0" "exited 1" "running 0" "created 0" "missing" ""; do
    pass=0; fail=0; check_migrate "$state" >/dev/null
    if [ "$state" = "exited 0" ]; then expect "migrate state '$state' passes" "1/0" "$pass/$fail"
    else expect "migrate state '${state:-(empty)}' fails" "0/1" "$pass/$fail"; fi
  done
  expect "the newest migration is the highest version, other names ignored" 0010 \
    "$(printf '0002_b.sql\n0010_j.sql\n0009_i.sql\n9999_x.txt\nREADME.md\n0011_Bad.sql\n' | newest_migration)"
  expect "no migration file gives nothing" "" "$(printf 'README.md\n' | newest_migration)"
  pass=0; fail=0; check_schema_version 0001 0001 >/dev/null
  expect "equal versions pass" "1/0" "$pass/$fail"
  pass=0; fail=0; check_schema_version 0002 0001 >/dev/null
  expect "a database behind the image fails" "0/1" "$pass/$fail"
  pass=0; fail=0; check_schema_version 0001 0002 >/dev/null
  expect "a database ahead of the image fails" "0/1" "$pass/$fail"
  pass=0; fail=0; check_schema_version "" 0001 >/dev/null
  expect "an unreadable image fails" "0/1" "$pass/$fail"
  pass=0; fail=0; check_schema_version 0001 "" >/dev/null
  expect "an unreadable or empty schema_migrations fails" "0/1" "$pass/$fail"

  # Case 9: the proxy's host list and header rules, on canned values (no stack needed).
  echo "Case 9: the host list, when an empty one fails, and the four security headers (canned values)"
  expect "the list is split at commas, trimmed and lower-cased, empty entries dropped" "a.example|b.example" \
    "$(host_list ' A.Example, ,b.example ,' | paste -sd'|' -)"
  expect "an empty list gives no name" "" "$(host_list '')"
  local P_SAVED="$P" e
  P=cubebi; e=$(CUBEBI_EXPECT_HOSTS=0 expect_hosts && echo yes || echo no)
  expect "the live prefix without CUBEBI_EXPECT_HOSTS may have an empty list" no "$e"
  P=cubebi; e=$(CUBEBI_EXPECT_HOSTS=1 expect_hosts && echo yes || echo no)
  expect "CUBEBI_EXPECT_HOSTS=1 (CI) requires a list" yes "$e"
  P=cubebi-rb; e=$(CUBEBI_EXPECT_HOSTS=0 expect_hosts && echo yes || echo no)
  expect "a copy's prefix requires a list, whatever CUBEBI_EXPECT_HOSTS says" yes "$e"
  P="$P_SAVED"
  # The headers are kept in variables, as in the real run.
  local good ct=$'Content-Type: text/html\r\n' rp=$'Referrer-Policy: same-origin\r\n' csp2=$'Content-Security-Policy: default-src \'none\'\r\n'
  printf -v good 'HTTP/1.1 200 OK\r\n%s%s: %s\r\n%s: %s\r\n%s%s: %s\r\nCache-Control: no-cache\r\n\r\n' "$ct" \
    Content-Security-Policy "$CSP" X-Content-Type-Options nosniff "$rp" X-Frame-Options DENY
  expect "the four headers with their exact values pass" "" "$(printf '%s' "$good" | header_problems)"
  expect "a header value is read without the line end" no-cache "$(printf '%s' "$good" | header_value cache-control)"
  expect "another value fails" "X-Frame-Options is 'SAMEORIGIN'" \
    "$(printf '%s' "${good/X-Frame-Options: DENY/X-Frame-Options: SAMEORIGIN}" | header_problems)"
  expect "a missing header fails" "Referrer-Policy occurs 0 times" "$(printf '%s' "${good/"$rp"/}" | header_problems)"
  expect "a header that occurs twice fails (an upstream value left beside the proxy's)" \
    "Content-Security-Policy occurs 2 times" \
    "$(printf '%s' "${good/"$ct"/"$ct$csp2"}" | header_problems)"
  expect "only the last response's headers count" "" \
    "$(printf 'HTTP/1.1 100 Continue\r\n\r\n%s' "$good" | header_problems)"
  expect "no headers at all (an empty answer) fail" "no response headers were read" "$(printf '' | header_problems)"
  python3() { return 1; }
  expect "headers the parser cannot read fail instead of passing on nothing" "the response headers could not be read" \
    "$(printf '%s' "$good" | header_problems)"
  unset -f python3

  # Case 10: where the stack's internal token may be sent (G2-S2). docker (the published port of <prefix>-proxy and
  # the token read in <prefix>-platform) and curl are stubbed; each call is reported on file descriptor 3, and the
  # stand-in curl says whether the made-up token reached it on stdin. Nothing is sent anywhere.
  echo "Case 10: the internal token goes only to the proxy of the stack being checked (stubbed docker and curl)"
  local B_SAVED="$B" sends reads_t curls
  STUB_PUBLISHED=""; STUB_TOKEN=made-up-internal-token
  docker() {
    echo "@docker $*" >&3
    case "$*" in
      "port $P-proxy 8080/tcp") [ -z "$STUB_PUBLISHED" ] || printf '%s\n' "$STUB_PUBLISHED" ;;
      "exec $P-platform printenv CUBEBI_INTERNAL_TOKEN") echo "@token-read" >&3; [ -z "$STUB_TOKEN" ] || echo "$STUB_TOKEN" ;;
      *) return 1 ;;
    esac
  }
  curl() {
    echo "@curl" >&3
    case " $* " in *" @- "*) grep -q made-up-internal-token && echo "@token-sent" >&3 ;; esac
    printf 404
  }
  # token_case <CUBEBI_URL> <what docker port prints>: runs internal_token_checks with the counters reset; sets
  # reads_t (token reads), sends (requests that carried the token), curls (requests) and why (the first FAIL text).
  token_case() {
    B="$1"; parse_url; STUB_PUBLISHED="$2"; P=cubebi-selftest; pass=0; fail=0
    out="$({ internal_token_checks; echo "@counts $pass $fail"; } 3>&1)"
    why="$(printf '%s\n' "$out" | sed -n 's/^        //p' | head -1)"
    reads_t=$(printf '%s\n' "$out" | grep -c '^@token-read'); sends=$(printf '%s\n' "$out" | grep -c '^@token-sent')
    curls=$(printf '%s\n' "$out" | grep -c '^@curl')
    read -r _ pass fail < <(printf '%s\n' "$out" | grep '^@counts ')
    printf '      %s/%s checks passed/failed, %s token read(s), %s request(s), %s with the token%s\n' "$pass" "$fail" \
      "$reads_t" "$curls" "$sends" "${why:+: $why}"
  }
  local nspell; nspell=$(printf '%s\n' $INTERNAL_SPELLINGS | grep -c .)
  token_case http://127.0.0.1:18550 127.0.0.1:18550
  expect "a copy's URL and its own proxy: the token is read once and sent with every second request" \
    "4/0 1 $(((nspell + 3) * 2)) $((nspell + 3))" "$pass/$fail $reads_t $curls $sends"
  token_case http://localhost:18450 127.0.0.1:18450
  expect "localhost, even with the port the proxy publishes (it may resolve to ::1): all four fail, nothing sent" \
    "0/4 0 0" "$pass/$fail $reads_t $curls"
  token_case http://127.0.0.1:18550 127.0.0.1:18450
  expect "a copy's URL with the live prefix (CUBEBI_PREFIX forgotten): all four fail, no token read, nothing sent" \
    "0/4 0 0" "$pass/$fail $reads_t $curls"
  expect "  ... and the failure says which port the proxy publishes" yes \
    "$(case "$why" in *"publishes '127.0.0.1:18450', not 127.0.0.1:18550"*) echo yes ;; *) echo no ;; esac)"
  local u
  for u in "http://127.0.0.1:18451|127.0.0.1:18450|a mistyped port" "http://10.246.10.5:18450|127.0.0.1:18450|another host" \
    "https://127.0.0.1:18450|127.0.0.1:18450|https" "http://user@127.0.0.1:18450|127.0.0.1:18450|a user name in the URL" \
    "http://127.0.0.1|127.0.0.1:18450|no port" "http://127.0.0.1:18450||an unreadable published port"; do
    token_case "${u%%|*}" "$(printf '%s' "$u" | cut -d'|' -f2)"
    expect "${u##*|}: all four fail, no token read, nothing sent" "0/4 0 0" "$pass/$fail $reads_t $curls"
  done
  token_case http://127.0.0.1:18450 "127.0.0.1:18450"$'\n'"[::1]:18450"
  expect "a second published binding: all four fail, no token read, nothing sent" "0/4 0 0" "$pass/$fail $reads_t $curls"
  STUB_TOKEN=""
  token_case http://127.0.0.1:18550 127.0.0.1:18550
  expect "a token that cannot be read: the checks fail and no request carries a token" "0/4 0" "$pass/$fail $sends"
  unset -f docker curl
  B="$B_SAVED"; parse_url; P="$P_SAVED"

  # Case 11: the deployed-configuration rules, on canned values (no stack needed).
  echo "Case 11: mounts, image ids and the files Cube runs (canned values)"
  P=cubebi-x
  local tab=$'\t' rows
  rows="cubebi-x-db${tab}volume${tab}cubebi-x-pgdata${tab}/var/lib/docker/volumes/v/_data${tab}/var/lib/postgresql/data
cubebi-x-db${tab}bind${tab}${tab}/srv/x/db/init${tab}/docker-entrypoint-initdb.d
cubebi-x-cubestore${tab}volume${tab}cubebi-x-cubestore${tab}/var/lib/docker/volumes/s/_data${tab}/cube/data"
  local mount_row="cubebi-x-agent-1${tab}bind${tab}${tab}/srv/x/agents${tab}/app/agents${tab}"
  expect "agent config must be read-only" "" "$(printf '%s\n' "${mount_row}false" | mount_problems /srv/x)"
  expect "writable agent config is refused" 1 "$(printf '%s\n' "${mount_row}true" | mount_problems /srv/x | wc -l)"
  expect "db/init of <prefix>-db and volumes named <prefix>-… pass" "" "$(printf '%s\n' "$rows" | mount_problems /srv/x)"
  expect "the Cube configuration mounted from the tree fails" "cubebi-x-cube mounts /srv/x/cube at /cube/conf" \
    "$(printf '%s\n%s\n' "$rows" "cubebi-x-cube${tab}bind${tab}${tab}/srv/x/cube${tab}/cube/conf" | mount_problems /srv/x)"
  expect "another folder mounted into <prefix>-db fails" "cubebi-x-db mounts /srv/x/db/setup at /setup" \
    "$(printf '%s\n%s\n' "$rows" "cubebi-x-db${tab}bind${tab}${tab}/srv/x/db/setup${tab}/setup" | mount_problems /srv/x)"
  expect "db/init of another folder fails" "cubebi-x-db mounts /srv/x/db/init at /docker-entrypoint-initdb.d" \
    "$(printf '%s\n' "$rows" | mount_problems /srv/other)"
  expect "db/init mounted into another container fails" "cubebi-x-platform mounts /srv/x/db/init at /docker-entrypoint-initdb.d" \
    "$(printf '%s\n%s\n' "$rows" "cubebi-x-platform${tab}bind${tab}${tab}/srv/x/db/init${tab}/docker-entrypoint-initdb.d" | mount_problems /srv/x)"
  local anon; anon="$(printf '%064d' 7)"
  expect "an anonymous volume (64 hex characters) fails, naming the container (B1)" \
    "cubebi-x-db-setup mounts the volume $anon at /var/lib/postgresql/data, not named cubebi-x-…" \
    "$(printf '%s\n%s\n' "$rows" "cubebi-x-db-setup${tab}volume${tab}$anon${tab}/var/lib/docker/volumes/$anon/_data${tab}/var/lib/postgresql/data" | mount_problems /srv/x)"
  expect "  ... and so does a volume of another prefix (the live cubebi-pgdata in a copy cubebi-x)" \
    "cubebi-x-db mounts the volume cubebi-pgdata at /data, not named cubebi-x-…" \
    "$(printf '%s\n%s\n' "$rows" "cubebi-x-db${tab}volume${tab}cubebi-pgdata${tab}/var/lib/docker/volumes/p/_data${tab}/data" | mount_problems /srv/x)"
  expect "  ... and a volume whose name could not be read" "cubebi-x-cube mounts the volume (no name) at /x, not named cubebi-x-…" \
    "$(printf '%s\n%s\n' "$rows" "cubebi-x-cube${tab}volume${tab}${tab}/v${tab}/x" | mount_problems /srv/x)"
  local ida=sha256:aaaaaaaaaaaaaaaaaaaa idb=sha256:bbbbbbbbbbbbbbbbbbbb
  rows="cubebi-x-db${tab}postgres:16-alpine@sha256:f2${tab}$idb${tab}$ida
cubebi-x-platform${tab}cubebi-x-platform:local${tab}$ida${tab}$ida
cubebi-x-cube${tab}cubebi-x-cube:local${tab}$idb${tab}$idb"
  expect "containers running what their cubebi-…:local tag names pass; other images are not counted" "checked 2" \
    "$(printf '%s\n' "$rows" | image_problems | paste -sd'|' -)"
  expect "an image rebuilt but not deployed fails, naming the container" \
    "cubebi-x-cube-refresh runs aaaaaaaaaaaa, but cubebi-x-cube:local is now bbbbbbbbbbbb|checked 3" \
    "$(printf '%s\n%s\n' "$rows" "cubebi-x-cube-refresh${tab}cubebi-x-cube:local${tab}$ida${tab}$idb" | image_problems | paste -sd'|' -)"
  expect "a tag that no longer exists fails" "cubebi-x-proxy runs aaaaaaaaaaaa, but cubebi-x-proxy:local is missing|checked 3" \
    "$(printf '%s\n%s\n' "$rows" "cubebi-x-proxy${tab}cubebi-x-proxy:local${tab}$ida${tab}-" | image_problems | paste -sd'|' -)"
  local h1 h2 h3 tree_l
  h1=$(printf '%064d' 1); h2=$(printf '%064d' 2); h3=$(printf '%064d' 3)
  tree_l="$h1  cube.js
$h2  model/cubes/orders.yml
$h3  model/views/sales.yml"
  expect "the same files and hashes compare as the same" same "$(tree_diff "$tree_l" "$tree_l")"
  expect "a changed file differs" "cube.js differs (SHA-256)" "$(tree_diff "${tree_l/$h1/$h3}" "$tree_l")"
  expect "a model file missing from the container fails (the tree has it, the image does not)" \
    "model/views/sales.yml is missing from the container" "$(tree_diff "$(printf '%s\n' "$tree_l" | head -n 2)" "$tree_l")"
  expect "a file only in the container fails (deleted from the tree, still running)" \
    "model/views/sales.yml is in the container but not in the tree" "$(tree_diff "$tree_l" "$(printf '%s\n' "$tree_l" | head -n 2)")"
  expect "an unreadable list gives nothing (the check then fails)" "" "$(tree_diff "" "$tree_l")"
  expect "a line it cannot parse (a name sha256sum marks with a backslash) cannot be compared" \
    "could not compare: a line of the container list could not be read" \
    "$(tree_diff "$tree_l"$'\n'"\\$h2  model/odd\\\\name.yml" "$tree_l")"
  expect "  ... also a garbage line on one side" "could not compare: a line of the tree list could not be read" \
    "$(tree_diff "$tree_l" "$tree_l"$'\n'"garbage")"
  expect "a symbolic link (not a regular file) cannot be compared" \
    "could not compare: model/link.yml in the container is not a regular file" \
    "$(tree_diff "$tree_l"$'\n'"not-a-regular-file  model/link.yml" "$tree_l")"
  pass=0; fail=0; CUBEBI_EXPECT_TREE=0 tree_check cubebi-x-cube "$tree_l"$'\n'"garbage" "$tree_l" >/dev/null
  expect "  ... and fails even without CUBEBI_EXPECT_TREE" "0/1" "$pass/$fail"
  pass=0; fail=0; CUBEBI_EXPECT_TREE=1 tree_check cubebi-x-cube "${tree_l/$h1/$h3}" "$tree_l" >/dev/null
  expect "with CUBEBI_EXPECT_TREE=1 a difference fails" "0/1" "$pass/$fail"
  pass=0; fail=0
  out="$(CUBEBI_EXPECT_TREE=0 tree_check cubebi-x-cube "${tree_l/$h1/$h3}" "$tree_l")"
  expect "without it a difference is an information line, neither a pass nor a failure" "0/0 yes" \
    "$pass/$fail $(case "$out" in *"...."*"cube.js differs"*) echo yes ;; *) echo no ;; esac)"
  pass=0; fail=0; CUBEBI_EXPECT_TREE=0 tree_check cubebi-x-cube "" "$tree_l" >/dev/null
  expect "an unreadable container fails even without it" "0/1" "$pass/$fail"
  pass=0; fail=0; CUBEBI_EXPECT_TREE=1 tree_check cubebi-x-cube "$tree_l" "$tree_l" >/dev/null
  expect "the same files pass" "1/0" "$pass/$fail"
  P="$P_SAVED"

  # Case 12: Keycloak behind the proxy (ADR 0022), on canned values (no stack needed).
  echo "Case 12: the /auth header rules, the secret search, the live-address search and the one-shot checks (canned)"
  local kc_page kc_css proxy_page proxy_css
  printf -v kc_page 'HTTP/1.1 200 OK\r\nContent-Security-Policy: frame-src %s; frame-ancestors %s;\r\nX-Frame-Options: SAMEORIGIN\r\nReferrer-Policy: no-referrer\r\nStrict-Transport-Security: max-age=31536000\r\nX-Content-Type-Options: nosniff\r\n\r\n' "'self'" "'self'"
  printf -v kc_css 'HTTP/1.1 200 OK\r\nContent-Type: text/css\r\n\r\n'
  printf -v proxy_page 'HTTP/1.1 200 OK\r\nContent-Security-Policy: frame-src %s; frame-ancestors %s;\r\nX-Frame-Options: SAMEORIGIN\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\n\r\n' "'self'" "'self'"
  printf -v proxy_css 'HTTP/1.1 200 OK\r\nContent-Type: text/css\r\nContent-Security-Policy: %s\r\nX-Frame-Options: SAMEORIGIN\r\nReferrer-Policy: same-origin\r\nX-Content-Type-Options: nosniff\r\n\r\n' "$KC_DEFAULT_CSP"
  expect "a page whose own headers were kept, HSTS removed, passes" OK "$(header_rules "$proxy_page" "$kc_page")"
  expect "a static file given the four values where Keycloak sent none passes" OK "$(header_rules "$proxy_css" "$kc_css")"
  expect "Keycloak's policy replaced by the default fails" "yes" \
    "$(case "$(header_rules "$proxy_css" "$kc_page")" in *"Content-Security-Policy is"*"Keycloak sent it"*) echo yes ;; *) echo no ;; esac)"
  expect "Strict-Transport-Security passed on fails" "yes" \
    "$(case "$(header_rules "${proxy_page/X-Content/Strict-Transport-Security: max-age=1$'\r\n'X-Content}" "$kc_page")" in *"Strict-Transport-Security is present"*) echo yes ;; *) echo no ;; esac)"
  expect "a missing X-Frame-Options fails" "X-Frame-Options occurs 0 times" \
    "$(header_rules "${proxy_css/X-Frame-Options: SAMEORIGIN$'\r\n'/}" "$kc_css")"
  expect "nosniff twice fails" "X-Content-Type-Options occurs 2 times" \
    "$(header_rules "${proxy_css/X-Content-Type-Options: nosniff/X-Content-Type-Options: nosniff$'\r\n'X-Content-Type-Options: nosniff}" "$kc_css")"
  expect "headers that cannot be read fail" "the response headers could not be read (Keycloak)" "$(header_rules "$proxy_css" "")"
  expect "a made-up secret in a log line is counted" 1 "$(printf 'a\nx made-up-secret-1 y\nb\n' | leak_count $'made-up-secret-1\nmade-up-secret-2')"
  expect "a log without one counts 0" 0 "$(printf 'a\nb\n' | leak_count $'made-up-secret-1')"
  expect "a realm naming localhost:18450 is found, by its JSON path only" ".attributes.frontendUrl" \
    "$(printf '{"attributes":{"frontendUrl":"http://localhost:18450/auth","n":"a18450"}}' | python3 -I -c "$LIVE_ADDRESS_PY")"
  expect "  ... also URL-encoded (127.0.0.1%3A18456)" "[0].redirectUris[0]" \
    "$(printf '[{"redirectUris":["http%%3A%%2F%%2F127.0.0.1%%3A18456%%2F"]}]' | python3 -I -c "$LIVE_ADDRESS_PY")"
  expect "the copy's own addresses and digits that merely contain 1845 are not" "" \
    "$(printf '{"a":"http://127.0.0.1:18556/auth","b":"deadbeef18450"}' | python3 -I -c "$LIVE_ADDRESS_PY")"
  pass=0; fail=0; check_migrate "exited 1" cubebi-x-realm >/dev/null
  expect "a one-shot container of Keycloak that exited 1 fails" "0/1" "$pass/$fail"
  expect "  ... and the failure names it" yes "$(case "$(check_migrate "exited 1" cubebi-x-realm)" in *"cubebi-x-realm exited with code 0"*"docker logs cubebi-x-realm"*) echo yes ;; *) echo no ;; esac)"
  # temp_admins with a stubbed kc_get (G1 review of package 1, S4): a failed search is a failure, never "none".
  local rc_t out_t
  kc_get() { case "$*" in *exact=true*) [ "${STUB_NAME_RC:-0}" -eq 0 ] || return 1; printf '%s' "${STUB_NAME_OUT:-}" ;;
             *) [ "${STUB_MARK_RC:-0}" -eq 0 ] || return 1; printf '%s' "${STUB_MARK_OUT:-}" ;; esac; }
  STUB_NAME_RC=0 STUB_MARK_RC=0 STUB_NAME_OUT="" STUB_MARK_OUT=""
  rc_t=0; out_t="$(temp_admins made-up)" || rc_t=$?
  expect "no temporary admin: two empty searches count 0" "0 0" "$rc_t $out_t"
  STUB_NAME_OUT="temp-admin"$'\n' STUB_MARK_OUT="temp-admin"$'\n'
  rc_t=0; out_t="$(temp_admins made-up)" || rc_t=$?
  expect "the bootstrap admin found by name and by its mark counts (2 lines)" "0 2" "$rc_t $out_t"
  STUB_NAME_OUT="" STUB_MARK_OUT="" STUB_NAME_RC=1
  rc_t=0; out_t="$(temp_admins made-up)" || rc_t=$?
  expect "a failed search by name fails, printing no count" "1 " "$rc_t $out_t"
  STUB_NAME_RC=0 STUB_MARK_RC=1
  rc_t=0; out_t="$(temp_admins made-up)" || rc_t=$?
  expect "a failed search by the mark fails, printing no count" "1 " "$rc_t $out_t"
  unset -f kc_get; unset STUB_NAME_RC STUB_MARK_RC STUB_NAME_OUT STUB_MARK_OUT

  # Case 13: the drift check of realm cubebi (ADR 0023), on canned documents shaped like Keycloak's answers. Each kind
  # of difference must fail, and so must a read that failed (no document, or not JSON).
  echo "Case 13: the drift check of realm cubebi (canned documents)"
  local app="http://localhost:18450" good_realm good_idps good_groups good_roles good_client good_scope good_profile
  local good_master fails mut
  good_realm='{"realm":"cubebi","enabled":true,"sslRequired":"external","registrationAllowed":false,"resetPasswordAllowed":false,"editUsernameAllowed":false,"verifyEmail":false,"rememberMe":false,"registrationEmailAsUsername":false,"loginWithEmailAllowed":true,"duplicateEmailsAllowed":false,"attributes":{"cubebi_script_0001":"sha256:aa 0001_realm.json","cubebi_script_0002":"sha256:bb 0002_user_profile.sh","other":"x"}}'
  good_master='{"realm":"master","attributes":{"frontendUrl":"http://127.0.0.1:18456/auth"}}'
  good_idps='[]'; good_groups='[{"name":"all-countries","path":"/all-countries"},{"name":"finance","path":"/finance"}]'
  good_roles='[{"name":"admin"},{"name":"developer"},{"name":"explorer"},{"name":"viewer"},{"name":"offline_access"}]'
  good_client='[{"id":"c1","clientId":"bi-platform","enabled":true,"publicClient":false,"bearerOnly":false,"clientAuthenticatorType":"client-secret","standardFlowEnabled":true,"implicitFlowEnabled":false,"directAccessGrantsEnabled":false,"serviceAccountsEnabled":false,"fullScopeAllowed":false,"redirectUris":["http://localhost:18450/api/auth/callback"],"webOrigins":[],"secret":"made-up-secret-0123456789abcdef0123456789","attributes":{"pkce.code.challenge.method":"S256","post.logout.redirect.uris":"http://localhost:18450/","oauth2.device.authorization.grant.enabled":"false"},"protocolMappers":[{"name":"groups","protocolMapper":"oidc-group-membership-mapper","config":{"claim.name":"groups","full.path":"false","id.token.claim":"true","userinfo.token.claim":"true","access.token.claim":"false"}},{"name":"country","protocolMapper":"oidc-usermodel-attribute-mapper","config":{"claim.name":"country","user.attribute":"country","multivalued":"false","id.token.claim":"true","userinfo.token.claim":"true","access.token.claim":"false"}},{"name":"roles","protocolMapper":"oidc-usermodel-realm-role-mapper","config":{"claim.name":"roles","multivalued":"true","id.token.claim":"true","userinfo.token.claim":"true","access.token.claim":"false"}}]}]'
  good_scope='[{"name":"admin"},{"name":"developer"},{"name":"explorer"},{"name":"viewer"}]'
  good_profile='{"attributes":[{"name":"username","permissions":{"view":["admin","user"],"edit":["admin","user"]}},{"name":"country","multivalued":false,"permissions":{"view":["admin","user"],"edit":["admin"]}}]}'
  local recs="cubebi 0001 sha256:aa 0001_realm.json;cubebi 0002 sha256:bb 0002_user_profile.sh;"
  # mut <JSON> <python expression on d>: the document changed by one statement.
  mut() { python3 -I -c 'import json,sys; d=json.loads(sys.argv[1]); exec(sys.argv[2]); print(json.dumps(d))' "$1" "$2"; }
  rd() { local mode="$1" arg="$2" first=1 x; shift 2
    { for x in "$@"; do [ "$first" = 1 ] || printf '\n----\n'; printf '%s' "$x"; first=0; done; } |
      python3 -I -c "$REALM_DRIFT_PY" "$mode" ${arg:+"$arg"} 2>/dev/null || echo "could not run"; }
  export VERIFY_CLIENT_SECRET="made-up-secret-0123456789abcdef0123456789"
  expect "records: the tree's scripts recorded in cubebi, none in master: OK" OK "$(rd records "$recs" "$good_realm" "$good_master")"
  expect "records: a changed checksum fails" yes "$(case "$(rd records "${recs/sha256:aa/sha256:ab}" "$good_realm" "$good_master")" in *"not a script of this tree"*"not recorded"*) echo yes ;; *) echo no ;; esac)"
  expect "records: a version this tree lacks fails" yes "$(case "$(rd records "$recs" "$(mut "$good_realm" 'd["attributes"]["cubebi_script_0003"]="sha256:cc 0003_x.sh"')" "$good_master")" in *"0003"*) echo yes ;; *) echo no ;; esac)"
  expect "records: a script of this tree that is not recorded fails" yes "$(case "$(rd records "${recs}cubebi 0003 sha256:cc 0003_x.sh;" "$good_realm" "$good_master")" in *"not recorded: cubebi 0003"*) echo yes ;; *) echo no ;; esac)"
  expect "records: a record in master fails" yes "$(case "$(rd records "$recs" "$good_realm" "$(mut "$good_master" 'd["attributes"]["cubebi_script_0009"]="sha256:dd 0009_x.sh"')")" in *"master 0009"*) echo yes ;; *) echo no ;; esac)"
  expect "realm: the expected settings: OK" OK "$(rd realm "" "$good_realm" "$good_idps" "$good_groups" "$good_roles")"
  fails=0
  for mut_spec in 'd["registrationAllowed"]=True' 'd["sslRequired"]="none"' 'd["enabled"]=False'; do
    case "$(rd realm "" "$(mut "$good_realm" "$mut_spec")" "$good_idps" "$good_groups" "$good_roles")" in OK) ;; *) fails=$((fails + 1)) ;; esac
  done
  # The seven sign-in settings of 0001_realm.json (S1): each turned the other way, and each missing, fails by name.
  local s1n=0 s1f=0 k
  for k in resetPasswordAllowed editUsernameAllowed verifyEmail rememberMe registrationEmailAsUsername loginWithEmailAllowed duplicateEmailsAllowed; do
    for mut_spec in "d[\"$k\"]=not d[\"$k\"]" "del d[\"$k\"]"; do
      s1n=$((s1n + 1))
      case "$(rd realm "" "$(mut "$good_realm" "$mut_spec")" "$good_idps" "$good_groups" "$good_roles")" in
        *"$k is "*) s1f=$((s1f + 1)) ;;
        *) echo "        (not caught: $mut_spec)" ;;
      esac
    done
  done
  expect "realm: each of the seven sign-in settings of 0001 (password reset, user-name edits, e-mail verification, remember me, e-mail as user name, e-mail sign-in, duplicate e-mails) turned or missing: each of $s1n fails by name" "$s1n" "$s1f"
  case "$(rd realm "" "$good_realm" '[{"alias":"google"}]' "$good_groups" "$good_roles")" in OK) ;; *) fails=$((fails + 1)) ;; esac
  case "$(rd realm "" "$good_realm" "$good_idps" '[]' "$good_roles")" in OK) ;; *) fails=$((fails + 1)) ;; esac
  case "$(rd realm "" "$good_realm" "$good_idps" '[{"name":"finance","path":"/finance"}]' "$good_roles")" in *"/all-countries is missing"*) fails=$((fails + 1)) ;; esac
  case "$(rd realm "" "$good_realm" "$good_idps" "$good_groups" '[{"name":"admin"}]')" in OK) ;; *) fails=$((fails + 1)) ;; esac
  expect "realm: registration on, sslRequired none, disabled, an identity provider, no groups, no all-countries, a missing role: each fails" 7 "$fails"
  expect "client: the expected client, scope and secret: OK" OK "$(rd client "$app" "$good_client" "$good_scope")"
  fails=0; local n=0
  for mut_spec in 'd[0]["publicClient"]=True' 'd[0]["directAccessGrantsEnabled"]=True' 'd[0]["implicitFlowEnabled"]=True' \
    'd[0]["serviceAccountsEnabled"]=True' 'd[0]["standardFlowEnabled"]=False' 'd[0]["fullScopeAllowed"]=True' \
    'd[0]["attributes"]["pkce.code.challenge.method"]="plain"' 'del d[0]["attributes"]["pkce.code.challenge.method"]' \
    'd[0]["redirectUris"].append("http://attacker.example/*")' 'd[0]["redirectUris"]=["http://localhost:18450/*"]' \
    'd[0]["attributes"]["post.logout.redirect.uris"]="+"' 'd[0]["attributes"]["oidc.ciba.grant.enabled"]="true"' \
    'd[0]["protocolMappers"][0]["config"]["full.path"]="true"' 'd[0]["protocolMappers"][1]["config"]["user.attribute"]="locale"' \
    'd[0]["protocolMappers"][2]["config"]["id.token.claim"]="false"' 'd[0]["protocolMappers"].pop()' \
    'd[0]["protocolMappers"].append({"name":"extra","protocolMapper":"oidc-hardcoded-claim-mapper","config":{}})' \
    'd[0]["secret"]="another-secret"' 'd.append(dict(d[0]))' 'd.clear()' 'd[0]["bearerOnly"]=True' \
    'd[0]["clientAuthenticatorType"]="client-jwt"' 'd[0]["webOrigins"]=["*"]' 'd[0]["authorizationServicesEnabled"]=True'; do
    n=$((n + 1))
    case "$(rd client "$app" "$(mut "$good_client" "$mut_spec")" "$good_scope")" in
      OK) echo "        (not caught: $mut_spec)" ;;
      *"another-secret"* | *made-up-secret*) echo "        (the secret was printed: $mut_spec)" ;;
      *) fails=$((fails + 1)) ;;
    esac
  done
  case "$(rd client "$app" "$good_client" '[{"name":"admin"},{"name":"developer"},{"name":"explorer"},{"name":"viewer"},{"name":"offline_access"}]')" in OK) ;; *) fails=$((fails + 1)) ;; esac
  n=$((n + 1))
  expect "client: each of $n differences (public, direct grant, implicit, service account, no standard flow, full scope, PKCE plain or missing, a redirect URI added or widened, post-logout, CIBA, mapper full path, attribute, ID token, a mapper missing or added, the secret, two clients, none, bearer-only, authenticator, web origins, authorization, a wider scope) fails, never printing the secret" "$n" "$fails"
  expect "client: an empty VERIFY_CLIENT_SECRET fails (nothing to compare with)" yes \
    "$(case "$(VERIFY_CLIENT_SECRET="" rd client "$app" "$good_client" "$good_scope")" in OK) echo no ;; *) echo yes ;; esac)"
  expect "profile: country edited by admin only: OK" OK "$(rd profile "" "$good_profile")"
  fails=0
  for mut_spec in 'd["attributes"][1]["permissions"]["edit"]=["admin","user"]' 'd["attributes"].pop()' \
    'd["attributes"][1]["multivalued"]=True' 'd["unmanagedAttributePolicy"]="ENABLED"' 'd["attributes"][1]["permissions"]["view"]=["admin","user","other"]'; do
    case "$(rd profile "" "$(mut "$good_profile" "$mut_spec")")" in OK) ;; *) fails=$((fails + 1)) ;; esac
  done
  expect "profile: country editable by the user, missing, multivalued, unmanaged attributes on, an odd viewer: each fails" 5 "$fails"
  local good_fa
  good_fa="$(mut "$good_realm" 'd["attributes"]["cubebi_first_admin"]="2026-12-08T00:00:00Z 12345678-1234-1234-1234-123456789abc"')"
  expect "first administrator: marker and one exact owner OK; a missing account is information, not a failure" \
    "OK OK" "$(rd firstadmin "" "$good_fa" '[{"username":"owner"}]') $(rd firstadmin "" "$good_fa" '[]')"
  fails=0
  for docs in "$(mut "$good_fa" 'del d["attributes"]["cubebi_first_admin"]')|[]" \
    "$(mut "$good_fa" 'd["attributes"]["cubebi_first_admin"]="unreadable"')|[]" \
    "$good_fa|[{\"username\":\"owner\"},{\"username\":\"owner\"}]"; do
    case "$(rd firstadmin "" "${docs%%|*}" "${docs#*|}")" in OK) ;; *) fails=$((fails + 1)) ;; esac
  done
  expect "first administrator: a missing or unreadable marker and two exact owners each fail" 3 "$fails"
  fails=0
  for m in records realm client profile; do
    case "$(rd "$m" x "not json")" in "a read failed or was not JSON"*) fails=$((fails + 1)) ;; esac
  done
  case "$(rd realm "" "$good_realm" "$good_idps")" in OK) ;; *) fails=$((fails + 1)) ;; esac
  expect "a document that is not JSON (each mode), or documents missing: fails" 5 "$fails"

  # Case 14: package 4 of the 1.2 plan: the security settings, the clients and the demo users (canned documents).
  echo "Case 14: the security settings, the clients and the demo users of realm cubebi (canned documents)"
  local good_sec good_flow good_clients demo_docs
  good_sec='{"realm":"cubebi","passwordPolicy":"length(12) and maxLength(128) and notUsername(undefined) and notEmail(undefined) and passwordHistory(3)","bruteForceProtected":true,"bruteForceStrategy":"MULTIPLE","failureFactor":5,"waitIncrementSeconds":60,"maxFailureWaitSeconds":900,"maxDeltaTimeSeconds":43200,"quickLoginCheckMilliSeconds":1000,"minimumQuickLoginWaitSeconds":60,"permanentLockout":true,"maxTemporaryLockouts":15,"otpPolicyType":"totp","otpPolicyAlgorithm":"HmacSHA1","otpPolicyDigits":6,"otpPolicyPeriod":30,"otpPolicyLookAheadWindow":1,"otpPolicyCodeReusable":false,"browserFlow":"browser","ssoSessionIdleTimeout":1800}'
  # Shaped like Keycloak 26.8.2's executions of a new realm's browser flow (read on a throwaway Keycloak).
  good_flow='[{"level":0,"displayName":"Cookie","requirement":"ALTERNATIVE","providerId":"auth-cookie"},{"level":0,"displayName":"Organization","requirement":"ALTERNATIVE"},{"level":1,"displayName":"Browser - Conditional Organization","requirement":"CONDITIONAL"},{"level":2,"displayName":"Condition - user configured","requirement":"REQUIRED","providerId":"conditional-user-configured"},{"level":2,"displayName":"Organization Identity-First Login","requirement":"ALTERNATIVE","providerId":"organization"},{"level":0,"displayName":"forms","requirement":"ALTERNATIVE"},{"level":1,"displayName":"Username Password Form","requirement":"REQUIRED","providerId":"auth-username-password-form"},{"level":1,"displayName":"Browser - Conditional 2FA","requirement":"CONDITIONAL"},{"level":2,"displayName":"Condition - user configured","requirement":"REQUIRED","providerId":"conditional-user-configured"},{"level":2,"displayName":"Condition - credential","requirement":"REQUIRED","providerId":"conditional-credential"},{"level":2,"displayName":"OTP Form","requirement":"ALTERNATIVE","providerId":"auth-otp-form"},{"level":2,"displayName":"WebAuthn Authenticator","requirement":"DISABLED","providerId":"webauthn-authenticator"},{"level":2,"displayName":"Recovery Authentication Code Form","requirement":"DISABLED","providerId":"auth-recovery-authn-code-form"}]'
  expect "security: the values of 0003 and the default conditional second factor: OK" OK "$(rd security "" "$good_sec" "$good_flow")"
  fails=0; n=0
  for mut_spec in 'd["passwordPolicy"]="length(8)"' 'del d["passwordPolicy"]' 'd["bruteForceProtected"]=False' 'd["failureFactor"]=30' \
    'd["waitIncrementSeconds"]=1' 'd["maxFailureWaitSeconds"]=60' 'd["permanentLockout"]=False' 'd["maxTemporaryLockouts"]=0' \
    'd["quickLoginCheckMilliSeconds"]=0' 'd["maxDeltaTimeSeconds"]=1' 'd["bruteForceStrategy"]="LINEAR"' 'd["otpPolicyDigits"]=8' \
    'd["otpPolicyCodeReusable"]=True' 'd["otpPolicyAlgorithm"]="HmacSHA256"' 'd["browserFlow"]="my browser"'; do
    n=$((n + 1))
    case "$(rd security "" "$(mut "$good_sec" "$mut_spec")" "$good_flow")" in OK) echo "        (not caught: $mut_spec)" ;; *) fails=$((fails + 1)) ;; esac
  done
  for mut_spec in 'd[10]["requirement"]="DISABLED"' 'd[11]["requirement"]="ALTERNATIVE"' 'd[7]["requirement"]="REQUIRED"' \
    'del d[8]' 'd[7]["displayName"]="Something else"' 'd[8]["requirement"]="DISABLED"' 'del d[10]'; do
    n=$((n + 1))
    case "$(rd security "" "$good_sec" "$(mut "$good_flow" "$mut_spec")")" in OK) echo "        (not caught: $mut_spec)" ;; *) fails=$((fails + 1)) ;; esac
  done
  expect "security: each of $n differences (the policy changed or missing, brute force off or other numbers, no permanent lockout, the OTP policy, another browser flow; the OTP form or the condition disabled, WebAuthn enabled, the subflow required, renamed or missing) fails" "$n" "$fails"
  good_clients='[{"clientId":"account","directAccessGrantsEnabled":false},{"clientId":"account-console","directAccessGrantsEnabled":false},{"clientId":"admin-cli","directAccessGrantsEnabled":false},{"clientId":"bi-platform","directAccessGrantsEnabled":false,"secret":"made-up-secret-0123456789abcdef0123456789"},{"clientId":"bi-directory","directAccessGrantsEnabled":false},{"clientId":"broker","directAccessGrantsEnabled":false},{"clientId":"realm-management","directAccessGrantsEnabled":false},{"clientId":"security-admin-console","directAccessGrantsEnabled":false}]'
  expect "clients: the built-ins, bi-directory and bi-platform, no direct grant: OK" OK "$(rd clients "" "$good_clients")"
  fails=0; n=0
  for mut_spec in 'd[2]["directAccessGrantsEnabled"]=True' 'd[5]["directAccessGrantsEnabled"]=True' 'del d[0]["directAccessGrantsEnabled"]' \
    'd.append({"clientId":"added-by-hand","directAccessGrantsEnabled":False})' 'del d[3]' 'd[3]["clientId"]="other"'; do
    n=$((n + 1))
    case "$(rd clients "" "$(mut "$good_clients" "$mut_spec")")" in OK) echo "        (not caught: $mut_spec)" ;; *made-up-secret*) echo "        (the secret was printed)" ;; *) fails=$((fails + 1)) ;; esac
  done
  case "$(rd clients "" "$(mut "$good_clients" 'd[2]["directAccessGrantsEnabled"]=True')")" in *"admin-cli"*) ;; *) fails=$((fails - 1)) ;; esac
  expect "clients: each of $n differences (admin-cli or another client with a direct grant, or none said, a client added by hand, bi-platform missing or renamed) fails, naming the client" "$n" "$fails"
  # The demo users as seed-users.sh leaves them (documents built from its list).
  demo_docs="$(python3 -I -c '
import json
uae = "United Arab Emirates"
t = [("demo-ae", uae, 0, "viewer"), ("demo-sa", "Saudi Arabia", 0, "viewer"), ("demo-qa", "Qatar", 0, "viewer"),
     ("demo-kw", "Kuwait", 0, "viewer"), ("demo-om", "Oman", 0, "viewer"), ("demo-bh", "Bahrain", 0, "viewer"),
     ("demo-eg", "Egypt", 0, "viewer"), ("demo-jo", "Jordan", 0, "viewer"), ("demo-gb", "United Kingdom", 0, "viewer"),
     ("demo-de", "Germany", 0, "viewer"), ("demo-fr", "France", 0, "viewer"), ("demo-us", "United States", 0, "viewer"),
     ("demo-finance", uae, 1, "viewer"), ("demo-admin", uae, 0, "admin"), ("demo-developer", uae, 0, "developer"),
     ("demo-explorer", uae, 0, "explorer"), ("demo-viewer", uae, 0, "viewer")]
docs = [[{"username": u, "enabled": True, "attributes": {"country": [c]}} for u, c, f, r in t],
        [{"username": u} for u, c, f, r in t if f], [{"username": "demo-admin"}]]
docs += [[{"username": u} for u, c, f, r in t if r == role] for role in ("admin", "developer", "explorer", "viewer")]
print("\n----\n".join(json.dumps(d) for d in docs))')"
  rdd() { printf '%s' "$1" | python3 -I -c "$REALM_DRIFT_PY" demo 2>/dev/null || echo "could not run"; }
  # mutd <python statement on docs>: the demo documents changed by one statement.
  mutd() { printf '%s' "$demo_docs" | python3 -I -c 'import json,sys; docs=[json.loads(p) for p in sys.stdin.read().split("\n----\n")]; exec(sys.argv[1]); print("\n----\n".join(json.dumps(d) for d in docs))' "$1"; }
  expect "demo: the seventeen demo users with their countries, finance, all-countries and roles: OK" OK "$(rdd "$demo_docs")"
  fails=0; n=0
  for mut_spec in 'docs[0].pop(3)' 'docs[0][10]["attributes"]["country"]=["Germany"]' 'docs[0][0]["enabled"]=False' \
    'docs[1].clear()' 'docs[1].append({"username":"demo-ae"})' 'docs[2].clear()' 'docs[2].append({"username":"demo-ae"})' \
    'docs[3].append({"username":"demo-ae"})' 'docs[6].pop(0)' 'del docs[0][4]["attributes"]' 'docs.pop()'; do
    n=$((n + 1))
    case "$(rdd "$(mutd "$mut_spec")")" in OK) echo "        (not caught: $mut_spec)" ;; *) fails=$((fails + 1)) ;; esac
  done
  expect "demo: each of $n differences (a user missing, another country, disabled, finance left or joined, all-countries left or joined, a role added or missing, no country, a document missing) fails" "$n" "$fails"
  fails=0
  for m in security clients demo; do
    case "$(rd "$m" x "not json")" in "a read failed or was not JSON"*) fails=$((fails + 1)) ;; esac
  done
  expect "a document that is not JSON (security, clients, demo): fails" 3 "$fails"
  unset -f rdd mutd

  unset VERIFY_CLIENT_SECRET; unset -f mut rd
  # tree_records on this tree: every script read, with its realm.
  expect "tree_records reads this tree's realm scripts (0001, 0002, 0003 and 0004 of realm cubebi)" "cubebi 0001,cubebi 0002,cubebi 0003,cubebi 0004" \
    "$(tree_records | tr ';' '\n' | grep . | cut -d' ' -f1,2 | head -n 4 | paste -sd, -)"
  # drift_check fails closed on a failed read.
  local d_out; d_out="$(pass=0; fail=0; drift_check "made-up label" realm "" 'false' 'echo "[]"'; echo "$pass/$fail")"
  expect "drift_check: a read that fails fails the check without comparing" yes \
    "$(case "$d_out" in *"FAIL"*"made-up label"*"nothing was compared"*"0/1") echo yes ;; *) echo no ;; esac)"

  # Case 15: the listeners at the app's and the admin port (plan 1.3 package 0), on made-up listings in the shape of
  # `ss -Hltn`, each beside the proxy's own two lines; then socket_check with a stubbed ss (a function), and without
  # any ss; then --sockets-only run as a child process with ss, curl, docker and python3 stubbed (exported functions
  # that report each call on file descriptor 3), which shows that it sends no request and runs no docker command.
  echo "Case 15: the listeners at the app's and the admin port (made-up listings; stubbed ss, curl, docker, python3)"
  local own l sel
  own=$'LISTEN 0      4096       127.0.0.1:18450      0.0.0.0:*\nLISTEN 0      4096       127.0.0.1:18456      0.0.0.0:*'
  sp() { socket_problems "$1" 18450 18456; }
  expect "the proxy's own two listeners (and others at other ports) pass" "" \
    "$(sp "$own"$'\nLISTEN 0      511        [::1]:5432      [::]:*\nLISTEN 0      511        0.0.0.0:8888      0.0.0.0:*')"
  for l in '[::1]:18450' '[::1]%lo:18450' '[::]:18450' '*:18450' '0.0.0.0:18450' '[::1]:18456' '127.0.0.1%lo:18450' \
    '[::ffff:127.0.0.1]:18450' '127.0.0.2:18456'; do
    out="$(sp "$own"$'\n'"LISTEN 0      511        $l      [::]:*")"
    expect "a listener at $l beside them fails, and the failure names it" yes \
      "$(case "$out" in *"$l listens (only 127.0.0.1 may)"*) echo yes ;; *) echo no ;; esac)"
  done
  for l in '[::1]:1845' '[::1]:18451' '[::1]:184500' '[::1]:118450'; do
    expect "the near miss $l beside them passes" "" "$(sp "$own"$'\n'"LISTEN 0      511        $l      [::]:*")"
  done
  expect "an empty listing fails" "the listing is empty" "$(sp "")"
  expect "a listing without 127.0.0.1:18450 fails (the positive control)" yes \
    "$(case "$(sp "${own#*$'\n'}")" in *"no listener at 127.0.0.1:18450"*) echo yes ;; *) echo no ;; esac)"
  expect "a listing without 127.0.0.1:18456 fails (the positive control)" yes \
    "$(case "$(sp "${own%$'\n'*}")" in *"no listener at 127.0.0.1:18456"*) echo yes ;; *) echo no ;; esac)"
  expect "a line that is not five fields fails" yes \
    "$(case "$(sp "$own"$'\nLISTEN 0 4096 127.0.0.1:18450')" in *"not five fields"*) echo yes ;; *) echo no ;; esac)"
  STUB_SS="$own"; STUB_SS_RC=0
  ss() { [ -z "$STUB_SS" ] || printf '%s\n' "$STUB_SS"; return "$STUB_SS_RC"; }
  sc() { (B_PORT=18450; A_PORT=18456; pass=0; fail=0; socket_check >/dev/null; echo "$pass/$fail"); }
  expect "socket_check: the proxy's own listeners pass" "1/0" "$(sc)"
  STUB_SS="$own"$'\nLISTEN 0      511        [::1]%lo:18450      [::]:*'
  expect "socket_check: a squatter at [::1]%lo:18450 fails" "0/1" "$(sc)"
  STUB_SS=""; expect "socket_check: ss printing nothing fails" "0/1" "$(sc)"
  STUB_SS="$own"; STUB_SS_RC=1; expect "socket_check: ss exiting non-zero fails, whatever it printed" "0/1" "$(sc)"
  STUB_SS_RC=0
  expect "socket_check: no ss at all fails" "0/1" \
    "$(unset -f ss; PATH=/nonexistent-cubebi-verify-selftest-$$; B_PORT=18450; A_PORT=18456; pass=0; fail=0; socket_check >/dev/null; echo "$pass/$fail")"
  curl() { echo "@request curl" >&3; }
  docker() { echo "@request docker" >&3; }
  python3() { echo "@request python3" >&3; }
  export -f ss curl docker python3
  export STUB_SS STUB_SS_RC
  sel="$PWD/scripts/verify.sh"
  expect "control: the stand-ins reach a child process (a child's curl, docker and python3 calls are counted)" 3 \
    "$( { bash -c 'curl -s http://127.0.0.1:1/; docker ps; python3 -V'; } 3>&1 | grep -c '^@request')"
  STUB_SS="$own"
  out="$( { env -u CUBEBI_URL -u CUBEBI_ADMIN_URL bash "$sel" --sockets-only; echo "@exit $?"; } 3>&1 2>&1)"
  expect "--sockets-only on the proxy's own listeners: exit 0, one check passed, no request and no docker command" \
    "@exit 0 1 0" "$(printf '%s\n' "$out" | grep '^@exit') $(printf '%s\n' "$out" | grep -c 'All 1 checks passed') $(printf '%s\n' "$out" | grep -c '^@request')"
  STUB_SS="$own"$'\nLISTEN 0      511        [::1]:18456      [::]:*'
  out="$( { env -u CUBEBI_URL -u CUBEBI_ADMIN_URL bash "$sel" --sockets-only; echo "@exit $?"; } 3>&1 2>&1)"
  expect "--sockets-only with a listener at [::1]:18456: exit 1, named, no request and no docker command" \
    "@exit 1 1 0" "$(printf '%s\n' "$out" | grep '^@exit') $(printf '%s\n' "$out" | grep -c '\[::1\]:18456 listens') $(printf '%s\n' "$out" | grep -c '^@request')"
  STUB_SS="${own#*$'\n'}"
  out="$( { env -u CUBEBI_URL -u CUBEBI_ADMIN_URL bash "$sel" --sockets-only; echo "@exit $?"; } 3>&1 2>&1)"
  expect "--sockets-only with the app's listener missing (the proxy down): exit 1, the positive control says so" \
    "@exit 1 1 0" "$(printf '%s\n' "$out" | grep '^@exit') $(printf '%s\n' "$out" | grep -c 'no listener at 127.0.0.1:18450') $(printf '%s\n' "$out" | grep -c '^@request')"
  export -n -f ss curl docker python3; export -n STUB_SS STUB_SS_RC
  unset -f ss curl docker python3 sp sc

  # Case 16: plan 1.3 package 2: the analysis of the sign-in answers (SIGNIN_PY) and the drift check of the sessions
  # (REALM_DRIFT_PY sessions), on canned answers and documents. Each kind of difference must fail.
  echo "Case 16: the sign-in answers and the session settings (canned answers and documents)"
  expect "the made-up session cookies of the GET /api/me check are 43 base64url characters each, and differ (S1)" "yes yes yes" \
    "$([[ "$ME_MADE_UP_1" =~ ^[A-Za-z0-9_-]{43}$ ]] && echo yes || echo no) $([[ "$ME_MADE_UP_2" =~ ^[A-Za-z0-9_-]{43}$ ]] && echo yes || echo no) $([ "$ME_MADE_UP_1" != "$ME_MADE_UP_2" ] && echo yes || echo no)"
  local app="http://127.0.0.1:18450" st ch nm good_login mut_login n fails spec
  st="verify-selftest-state-0123456789abcdefghijklmnopqrstuvwxyz"; ch="verify-selftest-challenge-0123456789abcdefg"
  nm="cubebi_signin_$(printf '%s' "$st" | sha256sum | cut -c1-8)"
  good_login="HTTP/1.1 302 Found
Cache-Control: no-store
Location: $app/auth/realms/cubebi/protocol/openid-connect/auth?client_id=bi-platform&response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A18450%2Fapi%2Fauth%2Fcallback&scope=openid&state=$st&nonce=verify-selftest-nonce-0123456789abcdefghijklmnopqrstu&code_challenge=$ch&code_challenge_method=S256&max_age=36000
Set-Cookie: $nm=made-up-sealed-value; HttpOnly; Secure; SameSite=Lax; Path=/api/auth; Max-Age=600
"
  expect "login: the expected answer: OK" OK "$(printf '%s' "$good_login" | signin_answer login "$app" | cut -d' ' -f1)"
  # mut_login <sed expression>: the canned answer changed by one substitution.
  mut_login() { printf '%s' "$good_login" | sed "$1"; }
  fails=0; n=0
  for spec in 's/302 Found/303 See Other/' '/^Cache-Control/d' 's/max_age=36000/max_age=36000\&prompt=login/' \
    's/max_age=36000/max_age=36000\&code_verifier=x/' 's/&nonce=[^&]*//' 's/scope=openid/scope=openid%20offline_access/' \
    's/max_age=36000/max_age=3600/' 's/callback&scope/callbackx\&scope/' 's/client_id=bi-platform/client_id=account/' \
    "s/code_challenge=$ch/code_challenge=${ch%?}/" 's/code_challenge_method=S256/code_challenge_method=plain/' \
    's/response_type=code/response_type=token/' "s/state=$st/state=short/" 's/SameSite=Lax/SameSite=None/' \
    's/Path=\/api\/auth/Path=\//' 's/Max-Age=600/Max-Age=601/' 's/; HttpOnly//' 's/; Secure//' \
    "s/$nm=/cubebi_signin_00000000=/" "s/made-up-sealed-value/$st/" 's/^Set-Cookie.*/&\nSet-Cookie: cubebi_session=x; Path=\//' \
    's/^Set-Cookie.*//' 's/127.0.0.1:18450\/auth/localhost:18450\/auth/' 's/client_id=bi-platform/client_id=bi-platform\&client_id=bi-platform/' \
    's/Max-Age=600/Max-Age=600; Domain=127.0.0.1/'; do
    n=$((n + 1))
    case "$(mut_login "$spec" | signin_answer login "$app")" in OK*) echo "        (not caught: $spec)" ;; *) fails=$((fails + 1)) ;; esac
  done
  expect "login: each of $n differences (status, no-store, prompt, a code_verifier, no nonce, offline_access, max_age, redirect_uri, client_id, a short challenge, plain, response_type, a short state, the cookie's SameSite, Path, Max-Age, HttpOnly, Secure, name, value, a second cookie, none, localhost, a repeated parameter, a Domain) fails" "$n" "$fails"
  local r1 r2
  r1="$(printf 'HTTP/1.1 302 Found\r\nCache-Control: no-store\r\nLocation: %s/api/auth/login?x=1\r\n\r\n' "$app")"
  expect "redirect: 302 to the address, no cookie: OK" OK "$(printf '%s' "$r1" | signin_answer redirect "$app" "$app/api/auth/login?x=1")"
  fails=0
  case "$(printf '%s' "$r1" | signin_answer redirect "$app" "$app/api/auth/login?x=2")" in OK) ;; *) fails=$((fails + 1)) ;; esac
  case "$(printf '%s' "${r1%$'\r\n'}"$'Set-Cookie: cubebi_signin_00000000=x\r\n\r\n' | signin_answer redirect "$app" "$app/api/auth/login?x=1")" in OK) ;; *) fails=$((fails + 1)) ;; esac
  expect "redirect: another Location, or a cookie set: each fails" 2 "$fails"
  r2="$(printf 'HTTP/1.1 302 Found\r\nCache-Control: no-store\r\nLocation: %s/#/sign-in?error=state\r\nSet-Cookie: cubebi_signin_00000000=; Path=/api/auth; Max-Age=0\r\n\r\n' "$app")"
  expect "callback: 302 to the sign-in page with error=state, no session cookie: OK" OK "$(printf '%s' "$r2" | signin_answer callback "$app")"
  fails=0
  case "$(printf '%s' "${r2/error=state/error=failed}" | signin_answer callback "$app")" in OK) ;; *) fails=$((fails + 1)) ;; esac
  case "$(printf '%s' "${r2%$'\r\n'}"$'Set-Cookie: cubebi_session=made-up; Path=/; Max-Age=36000\r\n\r\n' | signin_answer callback "$app")" in OK) ;; *) fails=$((fails + 1)) ;; esac
  case "$(printf '%s' "${r2/302 Found/200 OK}" | signin_answer callback "$app")" in OK) ;; *) fails=$((fails + 1)) ;; esac
  expect "callback: another error code, a session cookie set, not a redirect: each fails" 3 "$fails"
  # The session settings (REALM_DRIFT_PY sessions).
  local s_realm s_clients s_def s_opt rds mutd2
  s_realm='{"realm":"cubebi","ssoSessionIdleTimeout":1800,"ssoSessionMaxLifespan":36000,"rememberMe":false,"revokeRefreshToken":false}'
  s_clients='[{"clientId":"bi-platform","secret":"made-up-secret-0123456789abcdef0123456789","attributes":{"pkce.code.challenge.method":"S256","client.session.idle.timeout":""}}]'
  s_def='[{"name":"acr"},{"name":"basic"},{"name":"email"},{"name":"profile"},{"name":"roles"},{"name":"web-origins"}]'
  s_opt='[{"name":"address"},{"name":"microprofile-jwt"},{"name":"organization"},{"name":"phone"}]'
  rds() { local first=1 x; { for x in "$@"; do [ "$first" = 1 ] || printf '\n----\n'; printf '%s' "$x"; first=0; done; } |
    python3 -I -c "$REALM_DRIFT_PY" sessions 2>/dev/null || echo "could not run"; }
  mutd2() { python3 -I -c 'import json,sys; d=json.loads(sys.argv[1]); exec(sys.argv[2]); print(json.dumps(d))' "$1" "$2"; }
  expect "sessions: idle 1800, maximum 36000, remember-me off, refresh-token revocation off, no override, the scopes without offline_access, no offline session: OK" \
    OK "$(rds "$s_realm" "$s_clients" "$s_def" "$s_opt" '{"count":0}')"
  fails=0; n=0
  for spec in 'd["ssoSessionIdleTimeout"]=1801' 'd["ssoSessionMaxLifespan"]=36001' 'd["rememberMe"]=True' 'del d["ssoSessionIdleTimeout"]' \
    'd["revokeRefreshToken"]=True' 'del d["revokeRefreshToken"]'; do
    n=$((n + 1)); case "$(rds "$(mutd2 "$s_realm" "$spec")" "$s_clients" "$s_def" "$s_opt" '{"count":0}')" in OK) echo "        (not caught: $spec)" ;; *) fails=$((fails + 1)) ;; esac
  done
  for spec in 'd[0]["attributes"]["client.session.idle.timeout"]="60"' 'd[0]["attributes"]["client.offline.session.max.lifespan"]="1"' 'd.append(dict(d[0]))'; do
    n=$((n + 1)); case "$(rds "$s_realm" "$(mutd2 "$s_clients" "$spec")" "$s_def" "$s_opt" '{"count":0}')" in OK) echo "        (not caught: $spec)" ;; *made-up-secret*) echo "        (the secret was printed)" ;; *) fails=$((fails + 1)) ;; esac
  done
  for spec in 'd.append({"name":"offline_access"})' 'd.pop()'; do
    n=$((n + 1)); case "$(rds "$s_realm" "$s_clients" "$s_def" "$(mutd2 "$s_opt" "$spec")" '{"count":0}')" in OK) echo "        (not caught: $spec)" ;; *) fails=$((fails + 1)) ;; esac
  done
  for spec in 'd.append({"name":"offline_access"})' 'd.pop(0)'; do
    n=$((n + 1)); case "$(rds "$s_realm" "$s_clients" "$(mutd2 "$s_def" "$spec")" "$s_opt" '{"count":0}')" in OK) echo "        (not caught: $spec)" ;; *) fails=$((fails + 1)) ;; esac
  done
  n=$((n + 1)); case "$(rds "$s_realm" "$s_clients" "$s_def" "$s_opt" '{"count":1}')" in OK) echo "        (not caught: an offline session)" ;; *) fails=$((fails + 1)) ;; esac
  n=$((n + 1)); case "$(rds "$s_realm" "$s_clients" "$s_def" "$s_opt" 'not json')" in "a read failed"*) fails=$((fails + 1)) ;; *) echo "        (not caught: a read that is not JSON)" ;; esac
  expect "sessions: each of $n differences (idle, maximum, remember-me, a missing idle, refresh-token revocation on or unread, a session setting or an offline one on bi-platform, two clients, offline_access back among the optional scopes, one missing, offline_access among the default ones, one missing, an offline session, a failed read) fails" "$n" "$fails"
  unset -f mut_login rds mutd2

  # The access judge (G1 pass 2 of plan 1.4 package 2): the refusal matcher accepts only the recorded refusal texts (a
  # time-out, a 401 or 403, "still waiting" or another error is no refusal), merged() keeps a failed batch beside
  # answered ones, and the B1, S1 and join checks fail on a wrong or missing answer and pass on refusals. Since plan 1.4
  # package 6: a failed batch with an empty error text is broken (carried note 5), and each refusal text is the one the
  # matrix's shared module (tests/api/access-lib.mjs of this tree) names for the same kind.
  local acc
  acc="$(ACCESS_LIB_TEXT="$(cat "$(dirname "$0")/../tests/api/access-lib.mjs" 2>/dev/null)" ACCESS_A=Germany ACCESS_B=France \
    python3 -I -c "$ACCESS_PY" selftest 2>&1)"
  printf '%s\n' "$acc" | grep '^FAIL ' | sed 's/^/        /'
  expect "access judge: the refusal matcher, merged(), an empty error text, the texts of the matrix and the B1, S1 and join checks on canned answers (60 assertions)" \
    "selftest 60 0" "$(printf '%s\n' "$acc" | tail -n 1)"

  # Case 17 (plan 1.5 package 1): the first administrator holds the realm role admin. kc_get and kc_raw are stubbed with
  # canned answers (a made-up marker id; nothing is asked of a container), and restored afterwards.
  echo "Case 17: the first administrator's realm role admin (canned answers, stubbed kcadm reads)"
  local saved_get saved_raw fa_id='12345678-1234-1234-1234-123456789abc' fa_realm fa_url out
  saved_get="$(declare -f kc_get)"; saved_raw="$(declare -f kc_raw)"
  fa_realm="{\"realm\":\"cubebi\",\"attributes\":{\"cubebi_first_admin\":\"2026-12-08T00:00:00Z $fa_id\"}}"
  fa_url="Resource not found for url: http://localhost:8080/auth/admin/realms/cubebi/users/$fa_id/role-mappings/realm/composite"
  STUB_REALM=""; STUB_REALM_RC=0; STUB_ROLES=""; STUB_ROLES_RC=0
  kc_get() { printf '%s' "$STUB_REALM"; return "$STUB_REALM_RC"; }
  kc_raw() { printf '%s' "$STUB_ROLES"; return "$STUB_ROLES_RC"; }
  # fa_case <realm> <realm rc> <roles answer> <roles rc>: pass/fail of the check, and whether it wrote an information line.
  fa_case() {
    STUB_REALM="$1"; STUB_REALM_RC="$2"; STUB_ROLES="$3"; STUB_ROLES_RC="$4"; pass=0; fail=0
    out="$(first_admin_role_check made-up-password label)"
    first_admin_role_check made-up-password label >/dev/null
    echo "$pass/$fail$(printf '%s\n' "$out" | grep -q '^  \.\.\.\.  first administrator: the marker' && echo ' info')"
  }
  local login_line='Logging into http://localhost:8080/auth as user admin of realm master'
  expect "holds admin (beside other roles, after kcadm's sign-in line): passes" "1/0" \
    "$(fa_case "$fa_realm" 0 "$login_line"$'\n''[{"name":"viewer"},{"name":"admin"},{"name":"default-roles-cubebi"}]' 0)"
  expect "holds admin alone, no sign-in line: passes" "1/0" "$(fa_case "$fa_realm" 0 '[{"name":"admin"}]' 0)"
  fails=0; n=0
  for roles in '[]' '[{"name":"developer"},{"name":"viewer"}]' '[{"name":"Admin"}]' '[{"name":"/admin"}]' '[{"name":"admin "}]' \
    '{"name":"admin"}' '["admin"]' 'not json' ''; do
    n=$((n + 1))
    case "$(fa_case "$fa_realm" 0 "$roles" 0)" in 0/1) fails=$((fails + 1)) ;; *) echo "        (not caught: $roles)" ;; esac
  done
  expect "no admin (none, lower roles, Admin, /admin, a padded name), not a list of roles, not JSON or empty: each of $n fails" "$n" "$fails"
  expect "the marker's account missing (kcadm's not-found line for exactly that read): passes with an information line" \
    "1/0 info" "$(fa_case "$fa_realm" 0 "$login_line"$'\n'"$fa_url" 1)"
  fails=0; n=0
  for spec in "the not-found line of another account|${fa_url/789abc/789abd}" "another failure|HTTP 500 Internal Server Error" \
    "the not-found line with more after it|$fa_url/x" "no answer at all|"; do
    n=$((n + 1))
    case "$(fa_case "$fa_realm" 0 "${spec#*|}" 1)" in 0/1) fails=$((fails + 1)) ;; *) echo "        (not caught: ${spec%%|*})" ;; esac
  done
  for spec in "realm unreadable|1|$fa_realm" "no marker|0|{\"realm\":\"cubebi\",\"attributes\":{}}" "a marker without an id|0|{\"attributes\":{\"cubebi_first_admin\":\"x\"}}" \
    "the realm not JSON|0|not json"; do
    n=$((n + 1)); local rest="${spec#*|}"
    case "$(fa_case "${rest#*|}" "${rest%%|*}" '[{"name":"admin"}]' 0)" in 0/1) fails=$((fails + 1)) ;; *) echo "        (not caught: ${spec%%|*})" ;; esac
  done
  expect "a failed read of the roles (another account's not-found line, another failure, no answer) or of the marker: each of $n fails" "$n" "$fails"
  eval "$saved_get"; eval "$saved_raw"; unset -f fa_case; unset STUB_REALM STUB_REALM_RC STUB_ROLES STUB_ROLES_RC

  # Case 18 (plan 1.7 package 1): the audit log's catalogue checks, on canned readouts (nothing is asked of a container).
  echo "Case 18: the audit log's four catalogue checks (canned readouts)"
  local al_good al_spec al_n al_fails al_what al_out al_file
  al_good="owner|bi_app"$'\n'"columns|$AUDIT_COLUMNS"$'\n'"checks|$AUDIT_CHECKS"$'\n'"trigger|$AUDIT_TRIGGER"$'\n'"others|$AUDIT_OTHERS"
  al_good+=$'\n'"function|$AUDIT_FUNCTION"
  pass=0; fail=0; audit_log_checks "$al_good" >/dev/null
  expect "the readout of migration 0004 (with 0009's action check and 0008's object type check) passes all four" "4/0" "$pass/$fail"
  # al_case <readout>: pass/fail of the four checks.
  al_case() { pass=0; fail=0; audit_log_checks "$1" >/dev/null; echo "$pass/$fail"; }
  al_n=0; al_fails=0
  while IFS='~' read -r al_what al_spec; do
    [ -n "$al_what" ] || continue
    al_n=$((al_n + 1))
    al_out="$(al_case "$(printf '%s\n' "$al_good" | sed -e "$al_spec")")"
    if [ "$al_out" = "3/1" ]; then al_fails=$((al_fails + 1)); else echo "        (not caught as one failure: $al_what, $al_out)"; fi
  done <<'CASES'
a disabled trigger~s/^trigger|enabled=O /trigger|enabled=D /
a trigger enabled for replicas only~s/^trigger|enabled=O /trigger|enabled=R /
a missing event (DELETE)~s/events=UPDATE,DELETE,TRUNCATE/events=UPDATE,TRUNCATE/
a missing event (TRUNCATE)~s/events=UPDATE,DELETE,TRUNCATE/events=UPDATE,DELETE/
an extra event (INSERT)~s/events=UPDATE,DELETE,TRUNCATE/events=INSERT,UPDATE,DELETE,TRUNCATE/
a row-level trigger~s/level=statement/level=row/
an AFTER trigger~s/timing=BEFORE/timing=AFTER/
a WHEN condition~s/when=none/when=set/
an UPDATE OF column list~s/columns=none/columns=3/
a function of another name (the readout's fixed word)~s/function=public.audit_log_append_only()/function=another/
no trigger~s/^trigger|.*/trigger|none/
a second trigger (a BEFORE INSERT row trigger that returns NULL)~s/^others|triggers=1 /others|triggers=2 /
a rule (DO INSTEAD NOTHING on INSERT)~s/^others|\(.*\) rules=0$/others|\1 rules=1/
another owner~s/^owner|bi_app/owner|cubebi_admin/
an owner whose name holds a line break (as the readout prints it)~s/^owner|bi_app/owner|bi_?app/
a column whose name holds a line break (as the readout prints it)~s/,actor_name text/,actor_?name text/
a missing column (detail)~s/,detail jsonb not null default '{}'::jsonb//
a column that may be null (actor_sub)~s/actor_sub text not null/actor_sub text null/
an extra column~s/^columns|.*/&,ip text null/
an identity by default~s/identity always/identity by default/
an extra CHECK~s/^checks|.*/& ; apitest_audit_fail_closed CHECK (false) NOT VALID/
a missing CHECK (outcome)~s/ ; audit_log_outcome_check [^;]*$//
a CHECK without the report's object type~s/'chart'::text, 'report'::text, 'folder'::text, 'dashboard'/'chart'::text, 'folder'::text, 'dashboard'/
a CHECK without the folder's object type (0007's)~s/'report'::text, 'folder'::text, 'dashboard'/'report'::text, 'dashboard'/
a CHECK without the folder's actions (0007's)~s/, 'folder.create'::text, 'folder.update'::text, 'folder.delete'::text//
a CHECK without folder.update~s/, 'folder.update'::text//
a CHECK that allows another action~s/'view-as.stop'::text\]/'view-as.stop'::text, 'token.create'::text]/
a replaced function body~s/source=[0-9a-f]*/source=0000000000000000000000000000000000000000000000000000000000000000/
a function in another language~s/language=plpgsql/language=sql/
no function~s/^function|.*/function|none/
CASES
  expect "each of $al_n changes (a disabled trigger, a missing event, a row-level trigger, a WHEN condition, a second trigger, a rule, another owner, a missing column, an extra CHECK, a replaced function body, and the others) fails exactly its one check" \
    "$al_n" "$al_fails"
  expect "an unreadable catalogue (no readout) fails all four" "0/4" "$(al_case "")"
  # The readout's shape (G1 pass 2 S1): anything but the six keys, once each, in order, fails all four.
  al_n=0; al_fails=0
  while IFS='~' read -r al_what al_spec; do
    [ -n "$al_what" ] || continue
    al_n=$((al_n + 1))
    al_out="$(al_case "$(printf '%s\n' "$al_good" | sed -e "$al_spec")")"
    if [ "$al_out" = "0/4" ]; then al_fails=$((al_fails + 1)); else echo "        (not caught as four failures: $al_what, $al_out)"; fi
  done <<'CASES'
a trigger line followed by a stray line (a function name with a line feed, printed raw)~/^trigger|/a x()
a second others line before the real one, which shows a second trigger~s/^others|triggers=1 rules=0$/others|triggers=1 rules=0\nothers|triggers=2 rules=0/
a second others line after the real one~/^others|/p
no others line in the readout~/^others|/d
the trigger and others lines swapped~/^trigger|/{h;d};/^others|/G
a line with no key~$a x
an empty line after the checks line~s/^checks|.*/&\n/
a repeated function line~$p
CASES
  expect "each of $al_n readouts that are not exactly the six keys, once each, in order (a stray line after the trigger line, a forged others line before the real one, a missing or repeated line, lines out of order), fails all four" \
    "$al_n" "$al_fails"
  expect "no table (the readout of a database without migration 0004) fails all four" "0/4" \
    "$(al_case $'owner|none\ncolumns|none\nchecks|none\ntrigger|none\nothers|triggers=0 rules=0\nfunction|none')"
  # The pinned hash is the SHA-256 of the function's source in this tree's migration (the text between its two $$).
  al_file="$(dirname "$0")/../platform/migrations/0004_audit_log.sql"
  expect "the pinned function hash is that of the source in platform/migrations/0004_audit_log.sql" "$AUDIT_FUNCTION_SHA" \
    "$(python3 -I -c 'import hashlib, re, sys
m = re.search(r"AS \$\$(.*?)\$\$", open(sys.argv[1], encoding="utf-8").read(), re.S)
print(hashlib.sha256(m.group(1).encode()).hexdigest() if m else "no function in the file")' "$al_file" 2>/dev/null)"
  unset -f al_case

  # Case 19 (plan 1.7 package 3): the events settings of realm cubebi (realm script 0006), on canned documents.
  echo "Case 19: realm cubebi's admin and login events settings (canned documents)"
  local ev_good ev_recs ev_n ev_fails ev_what ev_spec ev_want ev_out
  # mut <JSON> <python statement on d> and rd <mode> <argument> <documents...>, as in case 13.
  mut() { python3 -I -c 'import json,sys; d=json.loads(sys.argv[1]); exec(sys.argv[2]); print(json.dumps(d))' "$1" "$2"; }
  rd() { local mode="$1" arg="$2" first=1 x; shift 2
    { for x in "$@"; do [ "$first" = 1 ] || printf '\n----\n'; printf '%s' "$x"; first=0; done; } |
      python3 -I -c "$REALM_DRIFT_PY" "$mode" ${arg:+"$arg"} 2>/dev/null || echo "could not run"; }
  ev_recs="cubebi 0001 sha256:aa 0001_realm.json;cubebi 0006 sha256:ff 0006_admin_events.sh;"
  ev_good='{"realm":"cubebi","adminEventsEnabled":true,"adminEventsDetailsEnabled":false,"eventsEnabled":false,"eventsExpiration":0,"attributes":{"cubebi_script_0001":"sha256:aa 0001_realm.json","cubebi_script_0006":"sha256:ff 0006_admin_events.sh","frontendUrl":""}}'
  expect "events: admin events on, details off, no expiration, login events off, this tree's records: OK" OK "$(rd events "$ev_recs" "$ev_good")"
  expect "events: before 0006 (admin events off, the records of 0001 to 0005 only): exactly 'admin events off'" "admin events off" \
    "$(rd events "$ev_recs" "$(mut "$ev_good" 'd["adminEventsEnabled"]=False; del d["attributes"]["cubebi_script_0006"]')")"
  ev_n=0; ev_fails=0
  while IFS='~' read -r ev_what ev_spec ev_want; do
    [ -n "$ev_what" ] || continue
    ev_n=$((ev_n + 1))
    ev_out="$(rd events "$ev_recs" "$(mut "$ev_good" "$ev_spec")")"
    case "$ev_out" in
      *"$ev_want"*) ev_fails=$((ev_fails + 1)) ;;
      *) echo "        (not caught as '$ev_want': $ev_what; got '$ev_out')" ;;
    esac
  done <<'CASES'
admin events off~d["adminEventsEnabled"]=False~admin events off
details on~d["adminEventsDetailsEnabled"]=True~admin events details (representations) on
an expiration set (the console's attribute)~d["attributes"]["adminEventsExpiration"]="3600"~an admin events expiration is set (attribute "adminEventsExpiration")
an empty expiration attribute~d["attributes"]["adminEventsExpiration"]=""~an admin events expiration is set
another attribute holding admin and expir, any case~d["attributes"]["cubebiADMINEventsExpiry"]="1"~an admin events expiration is set (attribute "cubebiADMINEventsExpiry")
a top-level field holding admin and expir~d["adminEventsExpiration"]=60~an admin events expiration may be set (field "adminEventsExpiration")
login events on~d["eventsEnabled"]=True~login events on
adminEventsEnabled absent~del d["adminEventsEnabled"]~adminEventsEnabled is missing
adminEventsDetailsEnabled absent~del d["adminEventsDetailsEnabled"]~adminEventsDetailsEnabled is missing
eventsEnabled absent~del d["eventsEnabled"]~eventsEnabled is missing
the three switches absent~del d["adminEventsEnabled"]; del d["adminEventsDetailsEnabled"]; del d["eventsEnabled"]~adminEventsEnabled is missing or not true or false; adminEventsDetailsEnabled is missing or not true or false; eventsEnabled is missing or not true or false
a switch as the string "true"~d["adminEventsEnabled"]="true"~adminEventsEnabled is missing or not true or false
no attributes map~del d["attributes"]~the realm attributes were not read
attributes holding no record of this tree~d["attributes"]={"frontendUrl":""}~hold no record of the realm scripts of this tree
a record with another checksum only~d["attributes"]={"cubebi_script_0006":"sha256:00 0006_admin_events.sh"}~hold no record of the realm scripts of this tree
CASES
  expect "events: each of $ev_n differences (admin events off, details on, an expiration by the console's attribute, empty, under another name or as a field, login events on, each switch and all three absent, a switch as a string, no attributes, attributes without this tree's records) fails by name" \
    "$ev_n" "$ev_fails"
  ev_out="$(rd events "$ev_recs" "$(mut "$ev_good" 'd["attributes"]["admin\nexpir"]="1"')")"
  expect "events: an attribute name with a line feed is printed on one line (escaped)" "1" "$(printf '%s\n' "$ev_out" | grep -c .)"
  expect "events: a read that was not JSON fails" yes "$(case "$(rd events "$ev_recs" "not json")" in "a read failed or was not JSON"*) echo yes ;; *) echo no ;; esac)"
  expect "events: no record of this tree given (an empty list) fails" yes \
    "$(case "$(rd events "" "$ev_good")" in *"hold no record of the realm scripts of this tree"*) echo yes ;; *) echo no ;; esac)"
  unset -f mut rd

  # Case 20 (plan 1.1 package 11, ADR 0038): the scan for superuser sessions on bi_app, on a planted tree in a temporary
  # folder. ADM stands for the superuser's name, @ENVADM@ for the variable that holds it, @PSQL@, @DUMPALL@ and
  # @RESTORE@ for the commands, @SAVED@ for a variable of ALLOWED and @CONN@ for psql's own \c, so that this file's own
  # scan does not find the planted lines.
  echo "Case 20: no superuser session on bi_app (a planted tree)"
  local ss_dir ss_n=0 ss_fails=0 ss_file ss_line ss_out
  ss_dir="$(mktemp -d "${TMPDIR:-/tmp}/cubebi-verify-selftest.XXXXXX")" || return 1
  ss_tree() { # ss_tree <file> <line, \n for a line break>: the clean tree with one more line in one file; prints the scan
    rm -rf -- "${ss_dir:?}/t"; mkdir -p "$ss_dir/t/scripts" "$ss_dir/t/docs/runbooks" "$ss_dir/t/db/setup"
    printf '%s\n' 'psql_db() { local d="$1"; shift; docker exec -i "$DB" psql -X -U ADM -d "$d" -At "$@"; }' 'rows() { psql_db "${1:-keycloak}" -c "select 1"; }' \
      'psql_db postgres -c "select 1 from pg_database where datname = '"'bi_app'"'"' 'docker exec "$DB" pg_dump -U bi_app -Fc bi_app >x' \
      '# docker exec "$DB" psql -U ADM -d bi_app' >"$ss_dir/t/scripts/a.sh"
    printf '%s\n' 'docker exec cubebi-db psql -U ADM -d "$saved" -c "select 1"' 'docker exec cubebi-db psql -U cubebi_ops -d bi_app' >"$ss_dir/t/docs/runbooks/b.md"
    printf '%s\n' 'q() { @PSQL@ -X -d "$1" -c "$2"; }' 'q postgres "select 1"' "psql -d postgres <<'SQL'" 'CREATE DATABASE bi_app OWNER bi_app;' SQL \
      'psql -X -U bi_app -d bi_app -c "select 1"' >"$ss_dir/t/db/setup/setup.sh"
    [ -z "$1" ] || printf '%b\n' "$2" >>"$ss_dir/t/$1"
    find "$ss_dir/t" -type f -exec sed -i -e 's/@ENVADM@/$POSTGRES_USER/g' -e 's/ADM/cubebi_admin/g' -e 's/@PSQL@/psql/g' \
      -e 's/@DUMPALL@/pg_dumpall/g' -e 's/@RESTORE@/pg_restore/g' -e 's/@SAVED@/saved/g' -e 's/@CONN@/\\c/g' {} +
    bi_app_session_problems "$ss_dir/t" 2>&1
  }
  expect "a tree whose sessions on bi_app run as bi_app or cubebi_ops passes" "" "$(ss_tree "" "")"
  expect "long options with a value, shortened ones, a bare client and a word at a string's end pass when they are not the superuser on bi_app" "" \
    "$(ss_tree scripts/a.sh 'docker exec "$DB" psql --command "select 1" --user=ADM --db=postgres\ndocker exec "$DB" psql --user cubebi_ops --db bi_app --set x=1\ncommand -v psql >/dev/null\necho "no psql"\ndocker exec -i "$DB" pg_restore -U ADM -wc -d keycloak <x')"
  while IFS='~' read -r ss_file ss_line; do
    [ -n "$ss_file" ] || continue
    ss_n=$((ss_n + 1)); ss_out="$(ss_tree "$ss_file" "$ss_line")"
    case "$ss_out" in
      *$'\n'* | "") echo "        (not caught as one line: $ss_line: $ss_out)" ;;
      "$ss_file:"*) ss_fails=$((ss_fails + 1)); echo "        $ss_out" ;;
      *) echo "        (another file named: $ss_out)" ;;
    esac
  done <<'CASES'
scripts/a.sh~docker exec "$DB" psql -X -U ADM -d bi_app -c "select 1"
docs/runbooks/b.md~docker exec cubebi-db pg_dump -U ADM -Fc --exclude-schema='restore_saved_*' \\\n  --exclude-table-data=public.sessions bi_app >x
scripts/a.sh~psql_db bi_app -c "select 1"
db/setup/setup.sh~q bi_app "select 1"
scripts/a.sh~rows bi_app
scripts/a.sh~x="$(docker exec "$DB" psql --username=ADM --dbname=bi_app -c 'select 1')"
scripts/a.sh~docker exec "$DB" sh -c "psql -U ADM bi_app"
scripts/a.sh~for d in bi_app; do docker exec "$DB" psql -U ADM -d "$d"; done
scripts/a.sh~docker exec "$DB" pg_restore -d bi_app -U "@ENVADM@" <x
db/setup/setup.sh~psql -X --username "@ENVADM@" --dbname bi_app -c "select 1"
scripts/a.sh~rd() { local d="${1:-bi_app}"; docker exec "$DB" psql -X -U ADM -d "$d" -c "select 1"; }\nrd
scripts/a.sh~rd() { docker exec "$DB" psql -X -U ADM -d "${1:-bi_app}" -c "select 1"; }\nrd
scripts/a.sh~docker exec -e PGUSER=ADM "$DB" @PSQL@ -X -d bi_app -c "select 1"
scripts/a.sh~docker exec -e PGUSER=ADM -e PGDATABASE=bi_app "$DB" @PSQL@ -X -c "select 1"
scripts/a.sh~docker exec "$DB" @PSQL@ -X -d bi_app -c "select 1"
scripts/a.sh~d=bi_app\ndocker exec "$DB" @PSQL@ -X -d "$d" -c "select 1"
scripts/a.sh~docker exec "$DB" /usr/local/bin/psql -U ADM -d bi_app -c "select 1"
scripts/a.sh~docker exec "$DB" "psql" -U ADM -d bi_app -c "select 1"
scripts/a.sh~rd2 () {\n  docker exec "$DB" psql -X -U ADM -d "$1" -c "select 1"\n}\nrd2 bi_app
scripts/a.sh~function rd3 {\n  docker exec "$DB" psql -X -U ADM -d "$1" -c "select 1"\n}\nrd3 bi_app
scripts/a.sh~d=bi_app\ndocker exec "$DB" psql -X -U ADM -d "$d" -c "select 1"
scripts/a.sh~rd4() {\n  local d="$1"\n  d=bi_app\n  docker exec "$DB" psql -X -U ADM -d "$d" -c "select 1"\n}
scripts/a.sh~rd5() { shift; docker exec "$DB" psql -X -U ADM -d "$1" -c "select 1"; }\nrd5 x bi_app
scripts/a.sh~psql_db "$@"
scripts/a.sh~psql_db postgres -d bi_app
scripts/a.sh~@SAVED@=bi_app\ndocker exec "$DB" psql -X -U ADM -d "$saved" -c "select 1"
scripts/a.sh~docker exec "$DB" psql -X -U ADM -v x="postgres" bi_app
scripts/a.sh~docker exec "$DB" psql -X -U ADM -d postgres -c "@CONN@ bi_app" -c "select 1"
scripts/a.sh~docker exec "$DB" @DUMPALL@ -U ADM >x
scripts/a.sh~docker exec "$DB" @PSQL@ "dbname=bi_app user=ADM" -c "select 1"
scripts/a.sh~docker exec -i "$DB" @RESTORE@ -U ADM --create -d postgres <x
db/setup/setup.sh~d=bi_app\npsql -X -d "$d" -c "select 1"
db/setup/setup.sh~@PSQL@ -X "dbname=bi_app" -c "select 1"
db/setup/setup.sh~psql -X -c "select 1"
scripts/a.sh~echo "select 1" | docker exec -i -e PGUSER=ADM -e PGDATABASE=bi_app "$DB" @PSQL@
scripts/a.sh~x="$(echo "select 1" | docker exec -i -e PGUSER=ADM -e PGDATABASE=bi_app "$DB" @PSQL@)"
scripts/a.sh~docker exec -i "$DB" sh -c "PGUSER=ADM PGDATABASE=bi_app @PSQL@" <x
scripts/a.sh~docker exec -e PGUSER=ADM -e PGDATABASE=bi_app "$DB" @PSQL@>x
scripts/a.sh~docker exec -i -e PGUSER=ADM -e PGDATABASE=bi_app "$DB" @PSQL@; true
scripts/a.sh~docker exec -i -e PGUSER=ADM -e PGDATABASE=bi_app "$DB" @PSQL@|cat
scripts/a.sh~docker exec -i --env-file x "$DB" @PSQL@ -X -c "select 1"
scripts/a.sh~docker exec "$DB" psql -X --user=ADM --db=bi_app -c "select 1"
scripts/a.sh~docker exec "$DB" psql -X --us ADM --d bi_app -c "select 1"
scripts/a.sh~docker exec "$DB" @PSQL@ --command "select 1" bi_app ADM
scripts/a.sh~docker exec "$DB" @PSQL@ --comm "select 1" "$d" "$u"
scripts/a.sh~docker exec "$DB" @PSQL@ -X -- bi_app ADM
scripts/a.sh~docker exec -i "$DB" @RESTORE@ -U ADM -wC -d postgres <x
scripts/a.sh~docker exec -i "$DB" @RESTORE@ -U ADM --creat -d postgres <x
scripts/a.sh~rd6() { local d="$1"; : "${d:=bi_app}"; docker exec "$DB" psql -X -U ADM -d "$d" -c "select 1"; }\nrd6 ""
scripts/a.sh~rd7() { local d="$1"; : "${d=bi_app}"; docker exec "$DB" psql -X -U ADM -d "$d" -c "select 1"; }\nrd7
scripts/a.sh~: "${@SAVED@:=bi_app}"
scripts/a.sh~"psql_db" bi_app -c "select 1"
scripts/a.sh~psql_db postgres --db=bi_app
CASES
  expect "each of $ss_n planted sessions (direct, a dump over two lines, a helper, q in db/setup, a helper of a helper, long options in a substitution, inside a quoted command, a loop variable, pg_restore, --dbname in db/, and the forms that cannot be followed: a default, no user, a user or database in the environment, a path, name () {, function name {, a variable set elsewhere or again, shift, \$@, a later -d, an allowed variable set to bi_app, a change of the database, every database, a connection string, a restore that creates its database, a client that ends its line, a substitution, a string or a pipe's side, an environment file, shortened long options, a user given by position, a default set through :=, a helper's name in quotes) is found, by file" "$ss_n" "$ss_fails"
  expect "a tree without the folders is a failure, not a pass" 4 "$(mkdir -p "$ss_dir/empty"; bi_app_session_problems "$ss_dir/empty" | grep -c .)"
  rm -rf -- "${ss_dir:?}"; unset -f ss_tree

  # Case 21 (plan 1.6 package 2): the folders' catalogue checks, on canned readouts.
  echo "Case 21: the folders' two catalogue checks (canned readouts)"
  local fo_good fo_n=0 fo_fails=0 fo_what fo_spec fo_out
  fo_good="table|$FOLDERS_TABLE"$'\n'"places|$FOLDERS_PLACES"
  fo_case() { pass=0; fail=0; folders_checks "$1" >/dev/null; echo "$pass/$fail"; }
  expect "the readout of migration 0008 passes both" "2/0" "$(fo_case "$fo_good")"
  while IFS='~' read -r fo_what fo_spec; do
    [ -n "$fo_what" ] || continue
    fo_n=$((fo_n + 1))
    fo_out="$(fo_case "$(printf '%s\n' "$fo_good" | sed -e "$fo_spec")")"
    if [ "$fo_out" = "1/1" ]; then fo_fails=$((fo_fails + 1)); else echo "        (not caught as one failure: $fo_what, $fo_out)"; fi
  done <<'CASES'
another owner~s/^table|bi_app;/table|cubebi_admin;/
a missing column (owner_sub)~s/,owner_sub text not null//
a creator that may be null~s/owner_sub text not null/owner_sub text null/
a time without its default~s/updated_at timestamp with time zone not null default now()/updated_at timestamp with time zone not null/
an extra column~s/,owner_sub/,path text null,owner_sub/
no primary key~s/ ; folders_pkey PRIMARY KEY (id)//
no check of its own parent~s/ ; folders_not_own_parent_check CHECK ((parent_id <> id))//
no check of a blank name~s/ ; folders_name_not_blank_check [^;]*;/ ;/
a longer name allowed~s/<= 200/<= 2000/
no folders table~s/^table|.*/table|none;none;none/
no folder_id on reports~s/,reports.folder_id integer null//
a folder_id with a default~s/reports.folder_id integer null/reports.folder_id integer null default 1/
a folder_id that must be set~s/dashboards.folder_id integer null/dashboards.folder_id integer not null/
a cascading reference (reports)~s/\(reports_folder_id_fkey .*\)ON DELETE RESTRICT/\1ON DELETE CASCADE/
a cascading reference (a folder's parent)~s/\(folders_parent_id_fkey[^;]*\)ON DELETE RESTRICT/\1ON DELETE CASCADE/
a cascading notice reference~s/ON DELETE SET NULL/ON DELETE CASCADE/
a reference that sets null~s/\(dashboards_folder_id_fkey[^;]*\)ON DELETE RESTRICT/\1ON DELETE SET NULL/
a reference with the default action~s/\(dashboards_folder_id_fkey[^;]*\) ON DELETE RESTRICT/\1/
a reference not validated~s/reports_folder_id_fkey on reports validated/reports_folder_id_fkey on reports not validated/
a missing reference~s/ ; reports_folder_id_fkey [^;]*;/;/
a missing index~s/ ; folders_parent_id_idx [^;]*;/ ;/
an invalid index~s/reports_folder_id_idx valid/reports_folder_id_idx not valid/
CASES
  expect "each of $fo_n changes (another owner, a missing or changed column, a missing key or check, a cascading, unvalidated or missing reference, a missing or invalid index, and the others) fails exactly its one check" \
    "$fo_n" "$fo_fails"
  expect "an unreadable catalogue, one line of the two, and a stray line each fail both" "0/2 0/2 0/2" \
    "$(fo_case "") $(fo_case "table|$FOLDERS_TABLE") $(fo_case "$fo_good"$'\nx')"
  unset -f fo_case

  # Case 22 (plan 1.6 package 3): the content permissions' catalogue check, on canned readouts.
  echo "Case 22: the content permissions' catalogue check (canned readouts)"
  local gr_n=0 gr_fails=0 gr_what gr_spec gr_out
  gr_case() { pass=0; fail=0; grants_check "$1" >/dev/null; echo "$pass/$fail"; }
  expect "the readout of migration 0009 passes" "1/0" "$(gr_case "grants|$GRANTS_TABLE")"
  while IFS='~' read -r gr_what gr_spec; do
    [ -n "$gr_what" ] || continue
    gr_n=$((gr_n + 1))
    gr_out="$(gr_case "$(printf 'grants|%s\n' "$GRANTS_TABLE" | sed -e "$gr_spec")")"
    if [ "$gr_out" = "0/1" ]; then gr_fails=$((gr_fails + 1)); else echo "        (not caught: $gr_what, $gr_out)"; fi
  done <<'CASES'
another owner~s/^grants|bi_app;/grants|cubebi_admin;/
no table~s/^grants|.*/grants|none;none;none;none;none/
a missing column (created_by)~s/,created_by text null//
a level that may be null~s/level text not null/level text null/
an extra column~s/,created_by/,expires_at date null,created_by/
a deny level~s/'full'::text\])))/'full'::text, 'deny'::text])))/
another kind of principal~s/'user'::text, /'user'::text, 'role'::text, /
more than one object in a row~s/dashboard_id) = 1/dashboard_id) >= 1/
no check that everyone has no name~s/ ; content_grants_principal_check [^;]*;/ ;/
two rows for one principal (no unique rule)~s/ ; content_grants_object_principal_key validated [^;]*;/ ;/
a unique rule that counts nulls as different~s/UNIQUE NULLS NOT DISTINCT/UNIQUE/
a report's grant that outlives it~s/\(content_grants_report_id_fkey .*public.reports(id)\) ON DELETE CASCADE/\1/
a folder's reference that sets null~s/public.folders(id) ON DELETE CASCADE/public.folders(id) ON DELETE SET NULL/
a dashboard's reference that is missing~s/;content_grants_dashboard_id_fkey [^;]* ; /;/
a reference not validated~s/content_grants_folder_id_fkey validated/content_grants_folder_id_fkey not validated/
a missing index~s/ ; content_grants_principal_idx valid [^;]*;/ ;/
an invalid index~s/content_grants_report_id_idx valid/content_grants_report_id_idx not valid/
no owner of a dashboard~s/;owner_sub text null$/;none/
an owner of a dashboard that must be set~s/;owner_sub text null$/;owner_sub text not null/
CASES
  expect "each of $gr_n changes (another owner, a missing or changed column, a changed or missing check, key, reference or index, dashboards without owner_sub, and the others) fails the check" \
    "$gr_n" "$gr_fails"
  expect "an unreadable catalogue and a stray line each fail it" "0/1 0/1" "$(gr_case "") $(gr_case "grants|$GRANTS_TABLE"$'\nx')"
  unset -f gr_case

  echo "Self-test: $st_pass assertion(s) passed, $st_fail failed."
  [ "$st_fail" -eq 0 ] && { echo "Self-test passed."; return 0; }
  echo "Self-test FAILED."; return 1
}
# summary: the last line, and the exit status (1 if any check failed).
summary() {
  echo
  if [ "$fail" -eq 0 ]; then
    printf '\033[32mAll %d checks passed.\033[0m\n' "$pass"
  else
    printf '\033[31m%d of %d checks failed.\033[0m\n' "$fail" "$((pass + fail))"
    exit 1
  fi
}

sample_fingerprint() {
  docker exec "$P-db" psql -U cubebi_admin -d warehouse -Atc "select (select count(*) from sales.customers)||'/'||(select count(*) from sales.products)||'/'||(select count(*) from sales.orders)||'/'||(select count(*) from sales.order_items)||'/'||(select round(sum(quantity*unit_price*(1-discount)),2) from sales.order_items)||'/'||(select md5(string_agg(id||':'||customer_id||':'||created_at||':'||status||':'||channel, ',' order by id)) from sales.orders)" 2>/dev/null
}

case "${1:-}" in
  "") ;;
  --scheduled-copy)
    if [ "$#" -ne 1 ]; then echo 'Usage: scripts/verify.sh --scheduled-copy' >&2; exit 2; fi
    ./scripts/test-worker.sh && ./scripts/test-dashboard-files.sh
    exit $? ;;
  --ai-copy)
    if [ "$#" -ne 1 ] || [ "$P" != "$(slot_copy_project "$SLOT")" ] || [ "$P" = cubebi ]; then
      echo 'verify.sh: --ai-copy requires the designated rehearsal copy. Nothing was sent.' >&2
      exit 2
    fi
    . tests/operations/chat-copy/verify.sh || exit 2
    verify_chat_copy
    exit $? ;;
  --self-test) self_test; exit $? ;;
  --deploy-only) echo "Deployed configuration"; deployed_config_checks; summary; exit 0 ;;
  --sockets-only) echo "Listeners at the app's and the admin port (only this check; not a verification of the stack)"
    socket_check; summary; exit 0 ;;
  *) echo "verify.sh: unknown argument $1 (options: --self-test, --deploy-only, --sockets-only, --ai-copy, --scheduled-copy)" >&2; exit 2 ;;
esac

echo "Containers"
for c in $CONTAINERS; do
  state=$(docker inspect -f '{{.State.Status}}{{if .State.Health}}/{{.State.Health.Status}}{{end}}' "$c" 2>/dev/null || echo missing)
  case "$state" in running | running/healthy) ok "$c is $state" ;; *) bad "$c is $state" ;; esac
done
check_migrate "$(docker inspect -f '{{.State.Status}} {{.State.ExitCode}}' "$MIGRATE" 2>/dev/null || echo missing)"
for c in $KC_ONE_SHOTS; do
  check_migrate "$(docker inspect -f '{{.State.Status}} {{.State.ExitCode}}' "$c" 2>/dev/null || echo missing)" "$c"
done

echo "Deployed configuration"
deployed_config_checks

echo "Schema of bi_app"
newest_file=$(docker exec "$P-platform" ls -1 /app/migrations 2>/dev/null | newest_migration)
db_version=$(docker exec "$P-db" psql -X -U cubebi_ops -d bi_app -Atc "select max(version) from schema_migrations" 2>/dev/null)
check_schema_version "$newest_file" "$db_version"
# The sessions table (migration 0002_sessions.sql, plan 1.3 package 1, ADR 0025; 0005_session_issuer.sql, plan 1.4
# package 4, ADR 0035, which adds issuer; and 0006_view_as.sql, plan 1.4 package 8, ADR 0036, which adds view_as last):
# owned by bi_app, with exactly the columns of those files (name, type, NOT NULL, in order). Written here, not read from
# the files, so a table that drifted from them fails. A missing table gives no row and fails.
SESSIONS_COLUMNS="id_hash bytea not null,user_sub text not null,idp_sid text null,username text not null"
SESSIONS_COLUMNS+=",display_name text not null,email text not null,claims jsonb not null,csrf_token text not null"
SESSIONS_COLUMNS+=",refresh_enc bytea not null,auth_time timestamp with time zone not null"
SESSIONS_COLUMNS+=",created_at timestamp with time zone not null,last_seen_at timestamp with time zone not null"
SESSIONS_COLUMNS+=",validated_at timestamp with time zone not null,next_check_at timestamp with time zone not null"
SESSIONS_COLUMNS+=",expires_at timestamp with time zone not null,issuer text not null,view_as jsonb null"
check "bi_app has the table sessions, owned by bi_app, with exactly the columns of migrations 0002, 0005 and 0006" \
  "$(docker exec "$P-db" psql -X -U cubebi_ops -d bi_app -Atc "select pg_get_userbyid(c.relowner) || '|' ||
      (select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) ||
         case when a.attnotnull then ' not null' else ' null' end, ',' order by a.attnum)
       from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)
    from pg_class c where c.oid = to_regclass('public.sessions')" 2>/dev/null)" "bi_app|$SESSIONS_COLUMNS"
# No column of sessions holds a token in clear (rule 1 of plan 1.3): the only columns of a text or JSON type are the
# identity, the names, the claims, the CSRF token, the issuer (0005) and the view-as context (0006, whose names the
# platform refuses when they match this scan, plan 1.4 package 8, so a hit here means a row changed by hand or a fault);
# no row holds a JWT-shaped value (eyJ….….) in any of them; and
# every refresh_enc is a sealed value (version byte 1, at least the 29 bytes of version, nonce and tag), never a token.
# Only counts and column names are printed, never a value.
check "sessions can hold no token in clear: text and JSON columns are only the identity, names, claims, CSRF token, issuer and view-as context, none holds a JWT-shaped value, every refresh_enc is sealed" \
  "$(docker exec "$P-db" psql -X -U cubebi_ops -d bi_app -Atc "select
      (select coalesce(string_agg(attname, ',' order by attname), '') from pg_attribute
       where attrelid = to_regclass('public.sessions') and attnum > 0 and not attisdropped
         and atttypid in ('text'::regtype, 'varchar'::regtype, 'bpchar'::regtype, 'name'::regtype, 'json'::regtype,
                          'jsonb'::regtype, 'xml'::regtype))
      || '|' || (select count(*) from public.sessions
       where concat_ws(' ', user_sub, idp_sid, username, display_name, email, claims::text, csrf_token, issuer, view_as::text)
               ~ 'eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\.'
          or octet_length(refresh_enc) < 29 or get_byte(refresh_enc, 0) <> 1)" 2>/dev/null)" \
  "claims,csrf_token,display_name,email,idp_sid,issuer,user_sub,username,view_as|0"
# Migration 0003 (plan 1.3 package 5): one cut-off per user sub, with the database's timestamp of sign-out everywhere.
check "bi_app has signed_out_everywhere, owned by bi_app, with exactly user_sub and at" \
  "$(docker exec "$P-db" psql -X -U cubebi_ops -d bi_app -Atc "select pg_get_userbyid(c.relowner) || '|' ||
      (select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) ||
         case when a.attnotnull then ' not null' else ' null' end, ',' order by a.attnum)
       from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)
    from pg_class c where c.oid = to_regclass('public.signed_out_everywhere')" 2>/dev/null)" \
  "bi_app|user_sub text not null,at timestamp with time zone not null"
# The audit log (migration 0004_audit_log.sql, plan 1.7 package 1, ADR 0032): four checks of the catalogue, never of
# the rows (they hold on an empty table, and print no record): audit_log_checks below.
audit_log_checks "$(audit_log_readout)"
# The folders (migration 0008_folders.sql, plan 1.6 package 2, ADR 0040): two checks of the catalogue.
folders_checks "$(folders_readout)"
# Content permissions (migration 0009_content_permissions.sql, plan 1.6 package 3, ADR 0041): one check of the catalogue.
grants_check "$(grants_readout)"
# Verify the dashboard link target and unique constraint without reading any content.
check "dashboards.slug is nullable text with a unique constraint and format check" \
  "$(docker exec -e PGOPTIONS='-c search_path=pg_catalog' "$P-db" psql -X -U cubebi_ops -d bi_app -At -c "
    select format_type(a.atttypid, a.atttypmod), a.attnotnull,
      (select count(*) from pg_constraint c where c.conrelid=a.attrelid and c.convalidated and c.conkey=array[a.attnum]
         and ((c.contype='u' and c.conname='dashboards_slug_key') or (c.contype='c' and c.conname='dashboards_slug_check')))
    from pg_attribute a where a.attrelid='public.dashboards'::regclass and a.attname='slug' and not a.attisdropped" 2>/dev/null)" \
  "text|f|2"
# Check structure through the catalogue without reading private preset values.
preset_shape="$(docker exec -e PGOPTIONS='-c search_path=pg_catalog' "$P-db" psql -X -U cubebi_ops -d bi_app -At -c "
  select pg_get_userbyid(relowner),
    (select string_agg(attname, ',' order by attname collate \"C\") from pg_attribute
      where attrelid=t.oid and attnum>0 and not attisdropped and attnotnull),
    (select count(*) from pg_constraint where conrelid=t.oid and contype='f' and convalidated
      and confrelid='public.dashboards'::regclass and confdeltype='c'),
    (select count(*) from pg_index where indrelid=t.oid and indisvalid and indisunique and indpred is not null),
    (select count(*) from pg_constraint where conrelid=t.oid and contype='c' and convalidated)
  from pg_class t where t.oid=to_regclass('public.dashboard_presets')" 2>/dev/null || true)"
check "dashboard_presets has its owner, required columns, dashboard cascade, name indexes and checks" \
  "$preset_shape" 'bi_app|created_at,dashboard_id,id,name,owner_sub,shared,updated_at,view|1|2|3'
# Migration 0013_dashboard_versions.sql (task 2.1.3): dashboards gains draft, revision and published_version, and
# dashboard_versions holds the published history. Structure only, through the catalogue; no row is read.
check "dashboards has draft (nullable jsonb), revision and published_version (integer, not null, default 1), in that order" \
  "$(docker exec -e PGOPTIONS='-c search_path=pg_catalog' "$P-db" psql -X -U cubebi_ops -d bi_app -At -c "
    select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) ||
      case when a.attnotnull then ' not null' else ' null' end ||
      coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), ''), ',' order by a.attnum)
    from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where a.attrelid = 'public.dashboards'::regclass and a.attname in ('draft', 'revision', 'published_version') and not a.attisdropped" 2>/dev/null)" \
  "draft jsonb null,revision integer not null default 1,published_version integer not null default 1"
versions_shape="$(docker exec -e PGOPTIONS='-c search_path=pg_catalog' "$P-db" psql -X -U cubebi_ops -d bi_app -At -c "
  select pg_get_userbyid(relowner),
    (select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) ||
      case when a.attnotnull then ' not null' else ' null' end ||
      coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), ''), ',' order by a.attnum)
     from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped),
    (select pg_get_constraintdef(oid) from pg_constraint where conrelid = t.oid and contype = 'p'),
    (select pg_get_constraintdef(oid) from pg_constraint where conrelid = t.oid and contype = 'f' and convalidated),
    (select count(*) from pg_constraint where conrelid = t.oid and convalidated)
  from pg_class t where t.oid = to_regclass('public.dashboard_versions')" 2>/dev/null || true)"
check "dashboard_versions has its owner, columns, primary key (dashboard_id, number) and cascade reference to dashboards, and a number check" \
  "$versions_shape" 'bi_app|dashboard_id integer not null,number integer not null,document jsonb not null,published_at timestamp with time zone not null default now(),published_by_name text null|PRIMARY KEY (dashboard_id, number)|FOREIGN KEY (dashboard_id) REFERENCES public.dashboards(id) ON DELETE CASCADE|3'

# Migrations 0017, 0019, 0034, 0035, 0036 and 0039. Check structure through the catalogue, without reading a person's notices.
notice_shape="$(docker exec -e PGOPTIONS='-c search_path=pg_catalog' "$P-db" psql -X -U cubebi_ops -d bi_app -At -c "
  select pg_get_userbyid(t.relowner),
    (select count(*) from pg_attribute where attrelid=t.oid and attnum>0 and not attisdropped),
    (select count(*) from pg_constraint where conrelid=t.oid and contype='f' and confdeltype='n' and convalidated),
    (select count(*) from pg_constraint where conrelid=t.oid and conname in ('notices_kind_check','notices_reference_check','notices_detail_check') and convalidated),
    (select count(*) from pg_index where indrelid=t.oid and indisunique and indisvalid and indpred is not null),
    (select count(*) from pg_constraint where conrelid=t.oid and (
      (conname='notices_kind_check' and pg_get_constraintdef(oid) like '%job_failed%' and pg_get_constraintdef(oid) like '%alert_fired%' and pg_get_constraintdef(oid) like '%dashboard_ready%' and pg_get_constraintdef(oid) like '%report_answer%' and pg_get_constraintdef(oid) like '%chat_answer%') or
      (conname='notices_detail_check' and pg_get_constraintdef(oid) like '%runId%' and pg_get_constraintdef(oid) like '%alertId%' and pg_get_constraintdef(oid) like '%deliveryId%' and pg_get_constraintdef(oid) like '%report_answer%' and pg_get_constraintdef(oid) like '%chat_answer%'))),
    (select count(*) from pg_index where indrelid=t.oid and indexrelid=to_regclass('public.notices_alert_run')
      and indisunique and indisvalid and pg_get_expr(indpred,indrelid) like '%alert_fired%'
      and pg_get_expr(indexprs,indrelid) like '%runId%'),
    (select count(*) from pg_index where indrelid=t.oid and indexrelid=to_regclass('public.notices_dashboard_run')
      and indisunique and indisvalid and pg_get_expr(indpred,indrelid) like '%dashboard_ready%'
      and pg_get_expr(indexprs,indrelid) like '%runId%'),
    (select count(*) from pg_index where indrelid=t.oid and indexrelid=to_regclass('public.notices_report_answer_run')
      and indisunique and indisvalid and pg_get_expr(indpred,indrelid) like '%report_answer%'
      and pg_get_expr(indexprs,indrelid) like '%runId%'),
    (select count(*) from pg_index where indrelid=t.oid and indexrelid=to_regclass('public.notices_chat_answer_run')
      and indisunique and indisvalid and pg_get_expr(indpred,indrelid) like '%chat_answer%'
      and pg_get_expr(indexprs,indrelid) like '%runId%')
  from pg_class t where t.oid=to_regclass('public.notices')" 2>/dev/null || true)"
check "notices has its owner, columns, deletion rules, checks and partial unique indexes" "$notice_shape" 'bi_app|11|3|3|7|2|1|1|1|1'

# Its read role and the sessions the scripts open on it (ADR 0038).
bi_app_session_check .
ops_role_check
# The purge runs at start and every 10 minutes. Allow that interval plus five minutes; an unreadable count fails too.
check "no session is more than 15 minutes past absolute expiry or 45 minutes idle (30-minute limit, purge and margin)" \
  "$(docker exec "$P-db" psql -X -U cubebi_ops -d bi_app -Atc "select count(*) from public.sessions
    where expires_at <= now() - interval '15 minutes'
       or last_seen_at <= now() - interval '45 minutes'" 2>/dev/null)" 0

echo "Proxy and platform"
check "$P-proxy publishes the app's address ($B_HOSTPORT)" \
  "$(docker port "$P-proxy" 8080/tcp 2>/dev/null | paste -sd' ' -)" "127.0.0.1:$B_PORT"
check "$P-platform publishes no port" \
  "$(docker inspect -f '{{range $p, $b := .HostConfig.PortBindings}}{{$p}} {{end}}' "$P-platform" 2>/dev/null || echo unreadable)" ""
check "platform health endpoint (through the proxy)" "$(curl -s --max-time 30 "$B/api/health")" '{"ok":true}'
check "the proxy serves the UI" "$(code "$B/")" 200

echo "Semantic layer (queried from inside $P-platform, plan 1.3 package 3)"
# These data checks query Cube from inside the network with a token signed in $P-platform (cube_inside above): the
# platform's own routes need a session from package 4 on, and this script never signs in. The proxy path to Cube
# (/cubejs-api through the proxy and the platform) is proven by the API tests (tests/api/cube-proxy.test.mjs).
views=$(cube_inside GET meta | python3 -I -c "import json,sys; print(','.join(sorted(c['name'] for c in json.load(sys.stdin)['cubes'])))" 2>/dev/null)
check "model exposes exactly the two public views" "$views" "orders_overview,sales"

# The newest query-log id before this script's queries (read through psql), or nothing when it cannot be read.
last_log_id() { local v; v="$(qlog_sql "select coalesce(max(id), 0) from public.query_log")"; [[ "$v" =~ ^[0-9]+$ ]] && echo "$v"; }
before=$(last_log_id)

# Wait only for an explicit build or query wait. A successful result with the
# wrong total is a verification failure even if a later request would pass.
# The bound is real: no request starts once 300 seconds have passed (bash SECONDS, whole seconds), and each
# request is cut off after 30, so the wait ends within 300 seconds plus one request.
db_total=$(docker exec "$P-db" psql -U cubebi_admin -d warehouse -Atc \
  "select round(sum(quantity*unit_price*(1-discount)),2) from sales.order_items" 2>/dev/null)
TQ='{"measures":["sales.revenue"]}'
WAIT_LIMIT=300
total_result=""; cube_total=""; waiting=no; wait_start=$SECONDS
wait_over() { [ $((SECONDS - wait_start)) -ge "$WAIT_LIMIT" ]; }
while :; do
  total_result=$(cube_inside GET load "$TQ")
  cube_total=$(echo "$total_result" | python3 -I -c "
import json, sys
d = json.load(sys.stdin)['data']
print(d[0].get('sales.revenue') or 0 if d else 0)" 2>/dev/null)
  if echo "$total_result" | grep -qE '"Continue wait"|No pre-aggregation partitions were built yet'; then
    :   # no partition yet, or the query is still running
  else
    break
  fi
  [ "$waiting" = no ] && info "waiting for the refresh worker to finish building the pre-aggregation..."
  waiting=yes
  wait_over || sleep 3
  if wait_over; then info "stopped waiting after $((SECONDS - wait_start))s (limit ${WAIT_LIMIT}s)"; break; fi
done
[ "$waiting" = yes ] && info "waited $((SECONDS - wait_start))s"
T="pre-aggregated revenue total equals the database total"
total_preagg=$(echo "$total_result" | used_preaggs)
if [ -z "$db_total" ]; then
  bad "$T" "the database total could not be read"
elif [ -z "$cube_total" ]; then
  bad "$T" "$(echo "$total_result" | head -c 200)"
elif [ "$total_preagg" != "$PREAGG" ]; then
  bad "$T" "expected the query to be served from '$PREAGG', got '$total_preagg'"
elif same_cents "$cube_total" "$db_total"; then
  ok "$T ($db_total)"
else
  bad "$T" "Cube $cube_total, database $db_total"
fi

# The month and category queries (check_month and check_category above), each retried on "Continue wait".
load_retry "$MQ"; check_month "$LOAD_ANSWER" "$db_total"
load_retry "$Q"; check_category "$LOAD_ANSWER"

sql_rows=$(cube_inside POST cubesql '{"query":"SELECT channel, MEASURE(revenue) FROM sales GROUP BY 1"}' | grep -c '"data"')
if [ "$sql_rows" -gt 0 ]; then ok "Semantic SQL over HTTP (cubesql) returns data"; else bad "Semantic SQL over HTTP (cubesql) returns data"; fi
convert=$(cube_inside POST convert-query '{"input":"sql","output":"rest","query":"SELECT category, MEASURE(revenue) FROM sales GROUP BY 1"}' |
  python3 -I -c "import json,sys; print(json.load(sys.stdin).get('status'))" 2>/dev/null)
check "SQL converts to a REST query (convert-query)" "$convert" "ok"
# The other two REST routes on Cube's SQL interface (they keep working with the SQL protocol closed, task 1.4.10).
# cubesql/params takes :name placeholders ($1 and ? are refused by Cube's planner).
params=$(cube_inside POST cubesql/params '{"query":"SELECT channel, MEASURE(revenue) FROM sales WHERE channel = :ch GROUP BY 1"}' |
  python3 -I -c "import json,sys; print(json.dumps(json.load(sys.stdin).get('params'), sort_keys=True))" 2>/dev/null)
check "SQL parameters are described (cubesql/params, a :name placeholder)" "$params" '[{"name": "ch", "type": "string"}]'
sqlfilters=$(cube_inside GET sql-filters "SELECT channel, MEASURE(revenue) FROM sales WHERE channel = 'web' GROUP BY 1" |
  python3 -I -c "import json,sys; d=json.load(sys.stdin); print(d.get('status'), json.dumps(d.get('filters'), sort_keys=True))" 2>/dev/null)
check "the filters of a SQL query are read (sql-filters)" "$sqlfilters" \
  'ok [{"member": "sales.channel", "operator": "equals", "values": ["web"]}]'

echo "Access policies on the sample model (plan 1.4 package 2, ADR 0030; made-up apitest-verify-… subjects, from inside $P-platform)"
# The database's own sums per country (revenue, cost, orders), read through psql; only "=" or a difference is printed.
# Also the number of rows the pre-aggregation revenue_by_day holds per country (one per day and combination of its
# other dimensions), and the smallest and largest cost of one order line.
ACCESS_TRUTH="$(docker exec "$P-db" psql -X -U cubebi_admin -d warehouse -Atc "select c.country, round(coalesce(sum(x.rev), 0), 2),
  round(coalesce(sum(x.cost), 0), 2), (select count(*) from sales.orders o2 join sales.customers c2 on c2.id = o2.customer_id
  where c2.country = c.country), count(distinct (c.segment, x.channel, x.status, x.brand, x.category, x.day)),
  coalesce(min(x.cost), 0), coalesce(max(x.cost), 0) from sales.customers c left join (select o.customer_id,
  oi.quantity * oi.unit_price * (1 - oi.discount) as rev, oi.quantity * p.unit_cost as cost, o.channel, o.status, p.brand,
  p.category, date_trunc('day', o.created_at::timestamptz at time zone 'UTC') as day from sales.order_items oi join sales.orders o
  on o.id = oi.order_id join sales.products p on p.id = oi.product_id) x on x.customer_id = c.id group by c.country order by 1" 2>/dev/null)"
access_reqs="$(ACCESS_A="$ACCESS_A" ACCESS_B="$ACCESS_B" python3 -I -c "$ACCESS_PY" requests 2>/dev/null)"
# One answer line per batch. The answers reach python on stdin, never as an argument: together they are larger than the
# 128 KiB a single argument may hold.
access_res="$(while IFS= read -r batch; do [ -n "$batch" ] || continue; access_inside "$batch"; echo; done <<<"$access_reqs")"
# Rule 6: the views meta lists for all-countries + finance, each asked as no group and no country.
access_r6="$(printf '%s' "$access_res" | ACCESS_A="$ACCESS_A" ACCESS_B="$ACCESS_B" python3 -I -c "$ACCESS_PY" rule6 2>/dev/null)"
access_res6="$(access_inside "${access_r6:-W10=}")"
access_lines="$(printf '%s\n%s\n' "$access_res" "$access_res6" |
  ACCESS_A="$ACCESS_A" ACCESS_B="$ACCESS_B" ACCESS_TRUTH="$ACCESS_TRUTH" python3 -I -c "$ACCESS_PY" judge 2>/dev/null)"
access_n=0
while IFS=$'\t' read -r verdict label why; do
  [ -n "$verdict" ] || continue
  access_n=$((access_n + 1))
  if [ "$verdict" = ok ]; then ok "$label"; else bad "$label" "$why"; fi
done <<<"$access_lines"
[ "$access_n" = "$ACCESS_CHECKS" ] ||
  for ((i = access_n; i < ACCESS_CHECKS; i++)); do bad "access policies: a check could not be judged ($access_n of $ACCESS_CHECKS were)"; done
unset ACCESS_TRUTH access_reqs access_res access_r6 access_res6 access_lines

echo "Access controls"
# Default deny (plan 1.3 package 4): all of these are harmless even on an older, open stack (rule 8). Each is checked
# without a cookie and with a made-up one, through the proxy; the body is never a valid write and every id is 0 or made up.
ACCESS_SPECS=(
  'GET /api/chat/status -'
  'GET /api/chat/schedule -' 'PUT /api/chat/schedule {}' 'DELETE /api/chat/schedule -' 'POST /api/chat/schedule/now {}'
  'GET /api/chat/menu -'
  'DELETE /api/threads {}'
  'POST /api/threads/0/run {}'
  'GET /api/threads -'
  'POST /api/threads {}'
  'GET /api/threads/0 -'
  'PUT /api/threads/0 {}'
  'DELETE /api/threads/0 -'
  'POST /api/threads/0/messages {}'
  'PUT /api/threads/0/messages/0/feedback {}'
  'GET /api/admin/ai -' 'POST /api/admin/ai/check {}'
  'GET /api/admin/jobs -'
  'GET /api/admin/model-drafts/sales -' 'POST /api/admin/model-drafts/sales {}' 'PUT /api/admin/model-drafts/sales {}'
  'GET /api/reports/0/delivery -' 'PUT /api/reports/0/delivery {}' 'DELETE /api/reports/0/delivery -' 'POST /api/reports/0/delivery/now {}'
  'GET /api/dashboards/0/delivery -' 'PUT /api/dashboards/0/delivery {}' 'DELETE /api/dashboards/0/delivery -' 'POST /api/dashboards/0/delivery/now {}'
  'GET /api/admin/usage -'
  'GET /api/admin/ai/usage -'
  'GET /api/admin/people -' 'GET /api/admin/people/0 -' 'GET /api/admin/groups -' 'GET /api/admin/groups/0 -'
  'GET /api/reports -' 'GET /api/reports/0 -' 'POST /api/reports {}' 'PUT /api/reports/0 {}' 'DELETE /api/reports/0 -'
  'POST /api/workbooks/0/duplicate {}'
  'GET /api/folders -' 'POST /api/folders {}' 'PUT /api/folders/0 {}' 'DELETE /api/folders/0 -'
  'GET /api/dashboards -' 'GET /api/dashboards/0 -' 'POST /api/dashboards {}' 'PUT /api/dashboards/0 {}'
  'DELETE /api/dashboards/0 -' 'POST /api/dashboards/0/items {}' 'PUT /api/dashboards/0/items/0 {}'
  'GET /api/query-performance -'
  'DELETE /api/dashboards/0/items/0 -' 'PUT /api/dashboards/0/order {}' 'GET /api/query-log -' 'GET /api/audit-log -'
  'GET /api/reports/0/alerts -' 'POST /api/reports/0/alerts {}' 'PUT /api/reports/0/alerts/0 {}' 'DELETE /api/reports/0/alerts/0 -' 'POST /api/reports/0/alerts/0/check {}'
  'POST /api/reports/0/download {}' 'POST /api/dashboards/0/download {}'
  'GET /api/dashboards/0/draft -' 'PUT /api/dashboards/0/draft {}' 'GET /api/dashboards/0/versions -' 'POST /api/dashboards/0/publish {}' 'POST /api/dashboards/0/restore {}'
  'POST /api/schedules/preview {}'
  'GET /api/dashboards/0/export -' 'POST /api/content/apply {}'
  'POST /api/content/approve {}'
  'GET /api/dashboard-links/verify-no-such-slug -' 'PUT /api/dashboards/0/slug {}'
  'GET /api/dashboards/0/presets -' 'POST /api/dashboards/0/presets {}' 'PUT /api/dashboards/0/presets/0 {}' 'DELETE /api/dashboards/0/presets/0 -'
  'GET /cubejs-api/v1/meta -' 'GET /cubejs-api/v1/load -' 'GET /cubejs-api/v1/cubesql/params -'
  'DELETE /cubejs-api/v1/running-query/verify-no-such-query -'
  'POST /api/admin/view-as {}' 'DELETE /api/admin/view-as -' 'POST /api/auth/logout-everywhere {}'
  'GET /api/reports/0/grants -' 'PUT /api/reports/0/grants {}'
  'GET /api/dashboards/0/grants -' 'PUT /api/dashboards/0/grants {}'
  'GET /api/inbox -' 'GET /api/inbox/unread -' 'GET /api/inbox/0/answer -' 'POST /api/inbox/read {}' 'POST /api/inbox/0/leave {}'
  'GET /api/folders/0/grants -' 'PUT /api/folders/0/grants {}' 'GET /api/people -'
)
access_answer() { # access_answer <method> <path> <body or -> <cookie>
  local method="$1" path="$2" body="$3" cookie="$4"
  if [ "$body" = - ]; then
    curl -s --max-time 30 -w ' %{http_code}' -X "$method" -H "Cookie: $cookie" "$B$path" 2>/dev/null
  else
    printf '%s' "$body" | curl -s --max-time 30 -w ' %{http_code}' -X "$method" -H "Cookie: $cookie" \
      -H 'Content-Type: application/json' --data-binary @- "$B$path" 2>/dev/null
  fi
}
wrong=""
for spec in "${ACCESS_SPECS[@]}"; do
  read -r method path body <<<"$spec"
  for cookie in '' "cubebi_session=$ME_MADE_UP_1"; do
    got="$(access_answer "$method" "$path" "$body" "$cookie")"
    [ "$got" = '{"error":"Not signed in"} 401' ] || wrong="$wrong [$method $path: $got]"
  done
done
check "every data route (${#ACCESS_SPECS[@]} method/path pairs) is 401 Not signed in without a cookie and with a made-up one" "$wrong" ""
# Strict, case-sensitive routing does not turn a misspelling into an open route. Both proxy and platform are walked.
ACCESS_SPELLINGS=(/Api/Reports /API/REPORTS/0 /api/reports/ /Api/Folders /API/FOLDERS/0 /api/folders/ /Cubejs-Api/v1/meta /api/auth/callback/x /api/health/x /API/me)
wrong=""
for path in "${ACCESS_SPELLINGS[@]}"; do
  for cookie in '' "cubebi_session=$ME_MADE_UP_1"; do
    got="$(access_answer GET "$path" - "$cookie")"; [ "$got" = '{"error":"Not signed in"} 401' ] || wrong="$wrong [$path: $got]"
  done
done
check "case, trailing-slash and extra-segment spellings through the proxy are 401 without and with a made-up session" "$wrong" ""
INSIDE_ACCESS_JS='
const paths = ["/Api/Reports", "/API/REPORTS/0", "/api/reports/", "/Api/Folders", "/API/FOLDERS/0", "/api/folders/", "/Cubejs-Api/v1/meta", "/api/auth/callback/x", "/api/health/x", "/API/me"];
(async () => { const out = []; for (const path of paths) for (const cookie of ["", "cubebi_session=" + "x".repeat(43)]) {
  const r = await fetch("http://127.0.0.1:8080" + path, { headers: { cookie } }); out.push(r.status + ":" + await r.text());
} console.log(out.join(" ")); })().catch(() => process.exit(1));
'
expected=""; for _ in "${ACCESS_SPELLINGS[@]}"; do expected="$expected 401:{\"error\":\"Not signed in\"} 401:{\"error\":\"Not signed in\"}"; done; expected="${expected# }"
check "the same spellings on the platform port inside the network are 401 without and with a made-up session" \
  "$(docker exec "$P-platform" node -e "$INSIDE_ACCESS_JS" 2>/dev/null)" "$expected"
printf -v big_body '%*s' 2097152 ''; big_body="{\"x\":\"$big_body\"}"
wrong=""
for body in '{malformed' "$big_body"; do
  got="$(access_answer POST /api/reports "$body" '')"; [ "$got" = '{"error":"Not signed in"} 401' ] || wrong="$wrong [$got]"
done
unset big_body
check "an unauthenticated malformed or 2 MB JSON body is 401 before the body parser, not 400 or 413" "$wrong" ""

# The proxy path's own checks (an unlisted Cube endpoint 404, the query-cancel route and its id check) need the
# platform's routes, which need a session from package 4 on: tests/api/cube-proxy.test.mjs makes them (plan 1.3
# package 3).

# /internal/... through the proxy: 404 from the proxy and never forwarded, with the stack's own token and without one
# (internal_token_checks above: the token is sent only to the proxy of the stack being checked).
internal_token_checks

# Inside the network the platform still checks the token (Cube's logger hook posts there), and its own host guard
# still refuses a foreign Host. Run in $P-cube with Node's http module, the script handed over on stdin from a shell
# variable (no file); it reads the token from the container's environment, so it is on no command line and never
# printed. These POSTs are refused and store nothing.
INNER_JS='
const http = require("node:http");
const token = process.env.CUBEBI_INTERNAL_TOKEN || "";
const req = (method, path, headers, body) => new Promise((resolve) => {
  const r = http.request({ host: "platform", port: 8080, method, path, headers, timeout: 15000 }, (res) => {
    res.resume(); res.on("end", () => resolve(String(res.statusCode)));
  });
  r.on("timeout", () => r.destroy(new Error("timeout")));
  r.on("error", () => resolve("error"));
  r.end(body);
});
const post = (h) => req("POST", "/internal/query-log", { "Content-Type": "application/json", ...h }, JSON.stringify({ records: [] }));
(async () => {
  if (!token) { console.log("no-token no-token no-token no-token"); return; }
  const same = [...token].map((c) => (c === "x" ? "y" : "x")).join(""); // differs at every position
  const out = [await post({}), await post({ "X-Cubebi-Internal": same }), await post({ "X-Cubebi-Internal": same + "x" }),
    await req("GET", "/api/health", { Host: "attacker.example:8080" })];
  console.log(out.join(" "));
})();
'
inner=$(printf '%s' "$INNER_JS" | docker exec -i "$P-cube" node - 2>/dev/null)
read -r in_none in_same in_other in_host < <(printf '%s\n' "${inner:-unreadable unreadable unreadable unreadable}")
check "in the network, the platform refuses /internal/query-log without a token" "$in_none" 403
check "in the network, the platform refuses a wrong token of the same length" "$in_same" 403
check "in the network, the platform refuses a wrong token of another length" "$in_other" 403
check "in the network, the platform's own host guard refuses a foreign Host" "$in_host" 403
# Cube's own port must verify token signatures, not just the presence of a token. Each refusal is matched by its status
# and Cube's error text (plan 1.4 package 7): Cube's token refusal ("Authorization header isn't set" or "Invalid token"),
# never the API scope refusal ("API scope is missing: …"), which is a 403 too. The forged and the expired token carry the
# role admin in cubebi.role, so that a Cube that stopped verifying tokens would serve them, and these checks would fail
# on exactly what they failed on before the scopes.
CUBE="${CUBE_URL:-http://127.0.0.1:18451}/cubejs-api/v1"
# status_error <curl arguments...>: "<status> <the error text of the JSON answer>", or "<status> -" for an answer
# without one. Only those two are printed, never the whole body (it may carry a request id, ADR 0034).
STATUS_ERROR_PY='
import json, sys
body, _, status = sys.stdin.read().rpartition("\n")
try:
    e = json.loads(body).get("error")
except Exception:
    e = None
print(status, e if isinstance(e, str) and e else "-")
'
status_error() { curl -s --max-time 30 -w '\n%{http_code}' "$@" | python3 -I -c "$STATUS_ERROR_PY" 2>/dev/null || echo unreadable; }
forged=$(python3 -I -c "
import base64, hashlib, hmac, json, time
b = lambda o: base64.urlsafe_b64encode(json.dumps(o).encode()).rstrip(b'=').decode()
head = b({'alg': 'HS256', 'typ': 'JWT'}) + '.' + b({'sub': 'verify', 'cubebi': {'role': 'admin'}, 'exp': int(time.time()) + 300})
sig = hmac.new(b'not-the-real-secret', head.encode(), hashlib.sha256).digest()
print(head + '.' + base64.urlsafe_b64encode(sig).rstrip(b'=').decode())")
check "Cube refuses a request without a token (403, its token refusal)" "$(status_error "$CUBE/meta")" "403 Authorization header isn't set"
check "Cube refuses a token that is not a JWT (403, its token refusal)" \
  "$(status_error -H 'Authorization: not-a-real-token' "$CUBE/meta")" "403 Invalid token"
check "Cube refuses a JWT signed with the wrong secret that names the role admin (403, its token refusal)" \
  "$(status_error -H "Authorization: $forged" "$CUBE/meta")" "403 Invalid token"
sleep 1
leaked=$(docker logs "$P-cube" --since 60s 2>&1 | grep -cF "$forged")
check "a rejected token is not written to the Cube container log" "$leaked" 0
# An expired token signed with the right secret, inside $P-platform (its own CUBEJS_API_SECRET, read from process.env;
# never printed), next to a valid one signed the same way: "<status> <error>|<status> <error>" comes back, nothing else.
# The valid one names the role viewer (whose scopes hold meta), the expired one the role admin.
EXPIRY_JS='
const crypto = require("node:crypto");
const secret = process.env.CUBEJS_API_SECRET || "";
const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sign = (p) => { const s = `${part({ alg: "HS256", typ: "JWT" })}.${part(p)}`; return `${s}.${crypto.createHmac("sha256", secret).update(s).digest("base64url")}`; };
const answer = async (token) => {
  const r = await fetch("http://cube:4000/cubejs-api/v1/meta", { headers: { authorization: token }, signal: AbortSignal.timeout(30000) });
  let e = null; try { e = JSON.parse(await r.text()).error; } catch {}
  return `${r.status} ${typeof e === "string" && e ? e : "-"}`;
};
(async () => {
  if (!secret) { console.log("unreadable"); return; }
  const now = Math.floor(Date.now() / 1000);
  const valid = await answer(sign({ sub: "cubebi-verify", cubebi: { role: "viewer" }, iat: now, exp: now + 300 }));
  const expired = await answer(sign({ sub: "cubebi-verify", cubebi: { role: "admin" }, iat: now - 360, exp: now - 60 }));
  console.log(`${valid}|${expired}`);
})().catch(() => console.log("unreadable"));
'
expiry="$(printf '%s' "$EXPIRY_JS" | docker exec -i "$P-platform" node - 2>/dev/null || echo unreadable)"
check "Cube refuses an expired JWT signed with the right secret, naming the role admin (403, its token refusal; a valid one signed the same way, naming viewer: 200)" \
  "$expiry" "200 -|403 Invalid token"

echo "API scopes per role inside Cube (plan 1.4 package 7, task 1.4.5, ADR 0034; made-up apitest-verify-… subjects, from inside $P-platform)"
# Tokens signed inside $P-platform with its own CUBEJS_API_SECRET, as above, for made-up subjects with the country
# Germany and no group (country-limited, outside finance), each with the role named in cubebi.role or with none; sent
# to http://cube:4000. Only the status and Cube's error text of each answer come back (never a body, a row or a token),
# and for the last check only whether the two answers were the same. A refusal counts only with the scope refusal's
# own text naming its scope. These requests leave rows for their made-up subjects in the query log on every run, the
# five refusals among them.
SCOPE_JS='
const crypto = require("node:crypto");
const secret = process.env.CUBEJS_API_SECRET || "";
const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sign = (p) => { const s = `${part({ alg: "HS256", typ: "JWT" })}.${part(p)}`; return `${s}.${crypto.createHmac("sha256", secret).update(s).digest("base64url")}`; };
const as = (sub, role) => {
  const p = { sub, cubeCloud: { groups: [], userAttributes: { country: "Germany" } } };
  if (role !== undefined) p.cubebi = { role };
  return p;
};
async function call(who, method, path, body) {
  if (!who.sub.startsWith("apitest-verify-")) return { status: 0, error: "refused: not an apitest-verify- subject" };
  const now = Math.floor(Date.now() / 1000);
  const token = sign({ ...who, iat: now, exp: now + 300 });
  for (let i = 0; i < 60; i++) {
    const init = { method, headers: { authorization: token }, signal: AbortSignal.timeout(30000) };
    if (body !== undefined) { init.headers["content-type"] = "application/json"; init.body = body; }
    const r = await fetch(`http://cube:4000/cubejs-api/${path}`, init);
    const text = await r.text();
    let j = null; try { j = JSON.parse(text); } catch {}
    if (j && j.error === "Continue wait") { await new Promise((s) => setTimeout(s, 1000)); continue; }
    const e = j && typeof j.error === "string" && j.error ? j.error : j ? "-" : "not JSON";
    return { status: r.status, error: e, body: j };
  }
  return { status: 0, error: "still waiting after 60 tries" };
}
const line = (a) => `${a.status} ${a.error}`;
const Q = (o) => `?query=${encodeURIComponent(JSON.stringify(o))}`;
const LOAD = Q({ measures: ["sales.revenue"], dimensions: ["sales.channel"] });
const ROWS = Q({ measures: ["sales.revenue", "sales.cost"], dimensions: ["sales.channel"] });
const hash = (v) => crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex");
(async () => {
  if (!secret) { console.log(JSON.stringify({ error: "no CUBEJS_API_SECRET in the platform container" })); return; }
  const none = as("apitest-verify-scope-none");
  const viewer = as("apitest-verify-scope-viewer", "viewer");
  const developer = as("apitest-verify-scope-developer", "developer");
  const out = {};
  out.noneLoad = line(await call(none, "GET", `v1/load${LOAD}`));
  out.noneMeta = line(await call(none, "GET", "v1/meta"));
  out.viewerLoad = line(await call(viewer, "GET", `v1/load${LOAD}`));
  out.viewerSql = line(await call(viewer, "GET", `v1/sql${LOAD}`));
  out.developerSql = line(await call(developer, "GET", `v1/sql${LOAD}`));
  out.developerGraphql = line(await call(developer, "POST", "graphql", JSON.stringify({ query: "{ __typename }" })));
  out.developerJobs = line(await call(developer, "POST", "v1/pre-aggregations/jobs"));
  // One identity, country-limited outside finance, as viewer and as admin: the same rows and the same masked members.
  const seen = [];
  for (const role of ["viewer", "admin"]) {
    const a = await call(as("apitest-verify-scope-rows", role), "GET", `v1/load${ROWS}`);
    const data = a.body && Array.isArray(a.body.data) ? a.body.data : null;
    // Cube 1.8.35 does not return maskedMembers in a load answer: a masked member is one whose value is null
    // in every row of the answer.
    const masked = data && data.length ? Object.keys(data[0]).filter((k) => data.every((r) => r[k] === null)).sort() : null;
    seen.push({ role, status: a.status, error: a.error, rows: data ? data.length : -1, masked: masked ? masked.length : -1, key: hash([data, masked]) });
  }
  const [v, ad] = seen;
  const sane = seen.every((x) => x.status === 200 && x.error === "-" && x.rows > 0 && x.masked > 0);
  out.sameRows = sane && v.key === ad.key ? "same" :
    seen.map((x) => `${x.role}: ${x.status} ${x.error === "-" ? "" : "error "}rows ${x.rows} masked ${x.masked}`).join("; ") + (sane ? "; different" : "");
  console.log(JSON.stringify(out));
})().catch((e) => console.log(JSON.stringify({ error: `unreadable: ${e && e.name ? e.name : "error"}` })));
'
scope_out="$(printf '%s' "$SCOPE_JS" | docker exec -i "$P-platform" node - 2>/dev/null || echo '{"error":"unreadable"}')"
scope_of() { printf '%s' "$scope_out" | KEY="$1" python3 -I -c 'import json, os, sys
d = json.load(sys.stdin); v = d.get(os.environ["KEY"])
print(v if isinstance(v, str) else "unreadable: " + str(d.get("error", "no answer"))[:120])' 2>/dev/null || echo unreadable; }
check "Cube refuses load to a token without a role, with the scope refusal (403, API scope is missing: data)" \
  "$(scope_of noneLoad)" "403 API scope is missing: data"
check "Cube refuses meta to a token without a role, with the scope refusal (403, API scope is missing: meta)" \
  "$(scope_of noneMeta)" "403 API scope is missing: meta"
check "Cube serves load to a viewer token (200, no error)" "$(scope_of viewerLoad)" "200 -"
check "Cube refuses sql to a viewer token, with the scope refusal (403, API scope is missing: sql)" \
  "$(scope_of viewerSql)" "403 API scope is missing: sql"
check "Cube serves sql to a developer token (200, no error)" "$(scope_of developerSql)" "200 -"
check "Cube refuses /graphql to a developer token, with the scope refusal (403, API scope is missing: graphql)" \
  "$(scope_of developerGraphql)" "403 API scope is missing: graphql"
check "Cube refuses pre-aggregations/jobs (an empty body) to a developer token, with the scope refusal (403, API scope is missing: jobs)" \
  "$(scope_of developerJobs)" "403 API scope is missing: jobs"
check "the role decides no row and no mask: one identity (Germany, outside finance) gets the same rows and masked members on load as viewer and as admin" \
  "$(scope_of sameRows)" "same"
# The backstop of a cube.js without the hook (step 3 of the plan): both Cube containers hold exactly the compose value.
for c in "$P-cube" "$P-cube-refresh"; do
  check "$c holds CUBEJS_DEFAULT_API_SCOPES=meta,data (the backstop without the hook; ADR 0034)" \
    "$(docker exec "$c" printenv CUBEJS_DEFAULT_API_SCOPES 2>/dev/null)" "meta,data"
done
# The platform signs no shared Cube token (ADR 0028): the built platform holds no literal of the old shared subject,
# and no query-log row since the platform container started names it. Only counts come back. Anything under /app/dist
# that cannot be read gives "unreadable", never a count: grep -r exits 2 for a file it could not read (even when other
# files matched), and the image's busybox grep exits 1 for a folder it could not open, so find, which exits 1 for one,
# walks the tree first.
OLD_SUBJECT=cubebi-web
LITERAL_SH='test -s /app/dist/cubeProxy.js && test -s /app/dist/cubeIdentity.js || exit 1
find /app/dist >/dev/null || exit 1
f="$(grep -rlF "$1" /app/dist)"; s=$?
[ "$s" -le 1 ] || exit 1
if [ -z "$f" ]; then echo 0; else printf "%s\n" "$f" | wc -l; fi'
literal="$(docker exec "$P-platform" sh -c "$LITERAL_SH" - "$OLD_SUBJECT" 2>/dev/null)" || literal=unreadable
[[ "$literal" =~ ^[[:space:]]*[0-9]+$ ]] || literal=unreadable
started="$(docker inspect -f '{{.State.StartedAt}}' "$P-platform" 2>/dev/null)" || started=""
if [[ "$started" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,9})?Z$ ]]; then
  shared_rows="$(qlog_sql "select count(*) from public.query_log where at >= '$started'::timestamptz and user_sub = '$OLD_SUBJECT'")"
  [[ "$shared_rows" =~ ^[0-9]+$ ]] || shared_rows=unreadable
else
  shared_rows=unreadable
fi
check "the platform signs no shared Cube token: built files holding the old subject, query-log rows naming it since the platform started" \
  "files:$(printf '%s' "$literal" | tr -d ' ') rows:$shared_rows" "files:0 rows:0"

echo "Host allow-list (the proxy, on every path)"
# A web page can aim its own domain at 127.0.0.1 (DNS rebinding); such requests carry a foreign Host header.
hcode() { code -H "Host: $1" "$B${2:-/api/health}"; } # hcode <Host value> [path]: the status of a GET
check "a foreign Host is refused on / (403)" "$(hcode "attacker.example:$B_PORT" /)" 403
check "a foreign Host is refused on /api/health (403)" "$(hcode "attacker.example:$B_PORT")" 403
check "localhost.attacker.example is refused (403)" "$(hcode localhost.attacker.example /)" 403
# HTTP/1.1 requires a Host header, so a request without one is sent as HTTP/1.0; an empty Host in HTTP/1.1 is refused
# by Caddy before any route (400).
check "a request with no Host is refused (403), an empty Host too (400)" \
  "$(code --http1.0 -H 'Host:' "$B/")/$(code -H 'Host;' "$B/")" 403/400
check "the service name platform is refused through the proxy (403)" "$(hcode platform /)/$(hcode platform:8080)" 403/403
wrong=""; n=0
for h in proxy cube db cube-refresh "$P-platform" "$P-proxy" 127.0.0.2 0.0.0.0 10.246.10.1 127.1 '[::2]' \
  '[::ffff:127.0.0.1]' 'localhost.'; do
  n=$((n + 1)); got=$(hcode "$h" /); [ "$got" = 403 ] || wrong="$wrong $h=$got"
done
if [ -z "$wrong" ]; then ok "$n other service names, IP literals and spellings are refused (403)"
else bad "$n other service names, IP literals and spellings are refused (403)" "got:$wrong"; fi
check "loopback names in any case and with a port are accepted on /api/health (LOCALHOST, Localhost:port, 127.0.0.1, [::1]:port)" \
  "$(hcode LOCALHOST) $(hcode "Localhost:$B_PORT") $(hcode 127.0.0.1) $(hcode "[::1]:$B_PORT")" "200 200 200 200"
# The one address (plan 1.3 package 0, D-1.3-a): a page load on any accepted name but $B_HOSTPORT is redirected there,
# with its path and query, by a 307 marked no-store (a 308 could be cached past a roll-back). /api is not redirected.
# hredir <Host value> <path>: "<status> <Cache-Control> <Location>" of a GET, from headers kept in a variable.
hredir() {
  local h; h="$(curl -s --max-time 30 -o /dev/null -D - -H "Host: $1" "$B$2" 2>/dev/null)"
  printf '%s %s %s' "$(printf '%s\n' "$h" | head -n 1 | cut -d' ' -f2)" "$(printf '%s\n' "$h" | header_value cache-control)" \
    "$(printf '%s\n' "$h" | header_value location)"
}
RD="a page load on another loopback name (Localhost:port, LOCALHOST, 127.0.0.1 without the port or with another, [::1]:port) is a 307, no-store, to the same path and query on $B_HOSTPORT"
wrong=""
for h in "Localhost:$B_PORT" LOCALHOST 127.0.0.1 "127.0.0.1:$((B_PORT + 1))" "[::1]:$B_PORT"; do
  got="$(hredir "$h" "/verify-redirect?a=1&b=%2F")"; [ "$got" = "307 no-store $B/verify-redirect?a=1&b=%2F" ] || wrong="$wrong [$h: $got]"
done
if [ -z "$wrong" ]; then ok "$RD"; else bad "$RD" "got:$wrong"; fi
# The names of CUBEBI_ALLOWED_HOSTS, as the proxy container has them (not a secret). The rehearsal and CI write two
# made-up names; on the live stack the list is usually empty and these two checks are skipped, unless
# CUBEBI_EXPECT_HOSTS=1 or the prefix is a copy's, where an empty list fails them.
L1="every listed name is accepted, also in upper case and with a port (/api/health 200; / a 307, no-store, to $B_HOSTPORT)"
L2="near misses of the listed names are refused (a suffix, a prefix, a trailing dot)"
mapfile -t listed < <(host_list "$(docker exec "$P-proxy" printenv CUBEBI_ALLOWED_HOSTS 2>/dev/null)")
if [ "${#listed[@]}" -eq 0 ]; then
  if expect_hosts; then
    why="CUBEBI_ALLOWED_HOSTS of $P-proxy is empty or unreadable, but this run must check listed names (CUBEBI_EXPECT_HOSTS=1 or a copy)"
    bad "$L1" "$why"; bad "$L2" "$why"
  else
    info "CUBEBI_ALLOWED_HOSTS is empty on this stack: the two checks of listed names are skipped"
  fi
else
  wrong=""
  for h in "${listed[@]}"; do
    up="$(printf '%s' "$h" | tr 'a-z' 'A-Z')"
    for v in "$h /api/health" "$up /api/health"; do
      got=$(hcode "${v% *}" "${v#* }"); [ "$got" = 200 ] || wrong="$wrong ${v% *}${v#* }=$got"
    done
    for v in "$h" "$up:$B_PORT"; do
      got="$(hredir "$v" /)"; [ "$got" = "307 no-store $B/" ] || wrong="$wrong [$v/: $got]"
    done
  done
  if [ -z "$wrong" ]; then ok "$L1 (${#listed[@]} names)"; else bad "$L1" "got:$wrong"; fi
  wrong=""
  for h in "${listed[@]}"; do
    for v in "$h.attacker.example" "${h}x" "x$h" "attacker.$h" "$h."; do
      got=$(hcode "$v" /); [ "$got" = 403 ] || wrong="$wrong $v=$got"
    done
  done
  if [ -z "$wrong" ]; then ok "$L2 (${#listed[@]} names)"; else bad "$L2" "got:$wrong"; fi
fi

echo "Security headers and the client's files"
# Headers and the page body are kept in shell variables (curl -D - and -o /dev/null): nothing is written to a file.
declare -A HDR=()
heads() { HDR[$1]="$(curl -s --max-time 30 -o /dev/null -D - "${@:2}")"; } # heads <name> <curl args...>
hv() { printf '%s\n' "${HDR[$1]:-}" | header_value "$2"; }                # hv <name> <header>: one header's value
status_of() { printf '%s\n' "${HDR[$1]:-}" | head -n 1 | cut -d' ' -f2; }   # status_of <name>: the status code
heads root "$B/"
ROOT_BODY="$(curl -s --max-time 30 "$B/")"
for spec in "${SECURITY_HEADERS[@]}"; do
  check "${spec%%|*} on / is exactly the set value" "$(hv root "${spec%%|*}")" "${spec#*|}"
done
asset="$(printf '%s' "$ROOT_BODY" | grep -oE '/assets/[A-Za-z0-9_.-]+\.js' | head -n 1)"
inline="$(printf '%s' "$ROOT_BODY" | python3 -I -c "
import re, sys
html = sys.stdin.read()
tags = re.findall(r'<script\b([^>]*)>(.*?)</script>', html, re.S | re.I)
print(sum(1 for attrs, body in tags if 'src=' not in attrs or body.strip()))
print('yes' if re.search(r'<script src=\"/theme-init\.js\"></script>', html) else 'no')" 2>/dev/null | paste -sd' ' -)"
check "index.html has no inline script and loads /theme-init.js as a classic script" "$inline" "0 yes"
heads asset "$B${asset:-/assets/none.js}"
heads api "$B/api/health"
heads missing "$B/verify-no-such-file"
heads foreign -H "Host: attacker.example:$B_PORT" "$B/"
heads internal -X POST "$B/internal/query-log"
wrong=""
for f in asset api missing foreign internal; do
  p="$(printf '%s\n' "${HDR[$f]}" | header_problems)"; [ -z "$p" ] || wrong="$wrong [$f: $p]"
done
if [ -z "$wrong" ]; then ok "the four headers are also exact, once each, on an asset, /api/health, a 404, a 403 and /internal"
else bad "the four headers are also exact, once each, on an asset, /api/health, a 404, a 403 and /internal" "$wrong"; fi
heads index "$B/index.html"
check "index.html is served no-cache (/ and /index.html)" \
  "$(hv root Cache-Control)/$(hv index Cache-Control)" "no-cache/no-cache"
check "a hashed asset (${asset:-none found}) is served immutable" "$(hv asset Cache-Control)" \
  "public, max-age=31536000, immutable"
heads compressed -H "Accept-Encoding: gzip" "$B${asset:-/assets/none.js}"
check "hashed client code accepts gzip and varies by encoding" \
  "$(hv compressed Content-Encoding)/$(hv compressed Vary)" "gzip/Accept-Encoding"
heads theme "$B/theme-init.js"
check "theme-init.js (no hash in its name) is served, no-cache and not immutable" \
  "$(status_of theme) $(hv theme Cache-Control)" "200 no-cache"
check "an unknown path is the file server's 404" "$(status_of missing)" 404

echo "Keycloak behind the proxy (ADR 0022)"
# Keycloak itself publishes nothing; the proxy publishes the admin listener on 127.0.0.1 only.
check "$P-keycloak publishes no port" \
  "$(docker inspect -f '{{range $p, $b := .HostConfig.PortBindings}}{{$p}} {{end}}' "$P-keycloak" 2>/dev/null || echo unreadable)" ""
check "$P-proxy publishes the admin listener ($A_HOSTPORT)" "$(docker port "$P-proxy" 8081/tcp 2>/dev/null | paste -sd' ' -)" "127.0.0.1:$A_PORT"
# master's issuer comes from its frontendUrl (set by $P-realm) whatever the request's host, so it is read inside the
# network (review pass 2, S3).
issuer="$(kc_direct /auth/realms/master/.well-known/openid-configuration | sed '1,/^\r\{0,1\}$/d' |
  python3 -I -c "import json,sys; print(json.load(sys.stdin)['issuer'])" 2>/dev/null)"
check "master's issuer (read inside the network) is the admin URL" "$issuer" "$A/auth/realms/master"
# Realm cubebi's issuer comes from KC_HOSTNAME, the one address (plan 1.3 package 0): read inside the network from
# $P-platform (a GET of the discovery document), and compared with the address this run checks, which is also what
# the proxy and the realm driver were given as CUBEBI_PUBLIC_URL.
issuer="$(docker exec "$P-platform" node -e "fetch('http://keycloak:8080/auth/realms/cubebi/.well-known/openid-configuration', { signal: AbortSignal.timeout(30000) }).then((r) => r.json()).then((j) => console.log(j.issuer)).catch(() => process.exit(1))" 2>/dev/null)"
check "realm cubebi's issuer (read inside the network) is $B/auth/realms/cubebi, the address $P-proxy and $P-realm were given" \
  "$issuer|$(realm_env "$P-proxy" CUBEBI_PUBLIC_URL)|$(realm_env "$P-realm" CUBEBI_PUBLIC_URL)" "$B/auth/realms/cubebi|$B|$B"

# The secrets of the env file (the admin password, the two database passwords, and all of them for the log check),
# under the same rule as the first SQL protocol check: for a copy, only the copy's own .env.
KC1="the temporary bootstrap admin is gone from master, and the administrator signs in"
KC2="$P-keycloak's role is refused on bi_app, and bi_app on keycloak: 'permission denied for database'"
KC3="no secret of the env file (CUBEBI_SESSION_KEY among them) is in the logs of $P-db, $P-db-setup, $P-realm, $P-keycloak, $P-proxy and $P-platform"
KC4="the copy's realms name no 1845x address of the live stack (rule 3 of the 1.2 plan)"
KR1="realm cubebi records exactly this tree's realm scripts (versions and SHA-256), and master none (ADR 0023)"
KR2="realm cubebi: enabled, sslRequired external, registration, password reset, user-name edits, e-mail verification, remember me and e-mail as user name off, e-mail sign-in on, duplicate e-mails off, no identity provider, groups finance and all-countries, the four roles"
KR3="client bi-platform: confidential, standard flow only, PKCE S256, no implicit flow, direct grant or service account, the exact redirect URIs, the mappers groups, country and roles, its scope, and the secret of the env file"
KR4="the user profile of realm cubebi: country, one value, edited by administrators only; unmanaged attributes off"
KR5="realm cubebi's security settings (0003): password policy, brute-force detection, OTP policy, a second factor for users who set one up, WebAuthn off"
KR6="the clients of realm cubebi are Keycloak's built-ins, bi-directory and bi-platform, and none allows a direct access grant"
KR7="the copy's demo users (scripts/seed-users.sh): each exists, enabled, with its country, its group and its role"
KR8="realm cubebi's sessions: SSO idle 1800 s and maximum 36000 s, remember-me off, refresh-token revocation off, no session setting on bi-platform, its client scopes without offline_access (0004), no offline session (plan 1.3 package 2)"
KR9="the once-only first administrator: cubebi_first_admin holds a readable creation time and user id, and at most one user is named exactly owner"
KR10="the first administrator (the account cubebi_first_admin names) is in the group all-countries (plan 1.4 package 2)"
KR11="the first administrator (the account cubebi_first_admin names) holds the realm role admin (plan 1.5 package 1)"
KR12="realm cubebi's events (0006): admin events on, their details (representations) off, no admin events expiration, login events off (plan 1.7 package 3)"
# The realm checks; the demo users only on a copy (they are not seeded on the live stack without the owner's word).
KR_ALL=("$KR1" "$KR2" "$KR3" "$KR4" "$KR5" "$KR6" "$KR8" "$KR9" "$KR10" "$KR11" "$KR12"); [ "$P" = cubebi ] || KR_ALL+=("$KR7")
if ! why="$(env_refusal)"; then
  bad "$KC1" "$why"; bad "$KC2" "$why"; bad "$KC3" "$why"
  [ "$P" = cubebi ] || bad "$KC4" "$why"
  for k in "${KR_ALL[@]}"; do bad "$k" "$why"; done
else
  KCPW="$(env_value KEYCLOAK_ADMIN_PASSWORD)"
  if [ -z "$KCPW" ]; then
    bad "$KC1" "no KEYCLOAK_ADMIN_PASSWORD in $ENV_FILE; nothing was sent"
    [ "$P" = cubebi ] || bad "$KC4" "no KEYCLOAK_ADMIN_PASSWORD in $ENV_FILE; nothing was sent"
    for k in "${KR_ALL[@]}"; do bad "$k" "no KEYCLOAK_ADMIN_PASSWORD in $ENV_FILE; nothing was sent"; done
  else
    signed="$(kc_get "$KCPW" realms/master --fields realm --format csv --noquotes)"
    rc=0; temps="$(temp_admins "$KCPW")" || rc=$?
    if [ "$signed" != master ]; then bad "$KC1" "the administrator $KC_ADMIN_USER could not sign in to master"
    elif [ "$rc" -ne 0 ]; then bad "$KC1" "the search for temporary admins in master failed, so none can be said to be gone"
    elif [ "$temps" != 0 ]; then bad "$KC1" "$temps temporary admin(s) found in master"
    else ok "$KC1"; fi
    # Rule 3: after the realm driver has run on a copy, no realm (nor master's clients) names a live address.
    if [ "$P" != cubebi ]; then
      where="$( { kc_get "$KCPW" realms; } | python3 -I -c "$LIVE_ADDRESS_PY" 2>/dev/null)"; rc=$?
      where2="$(kc_get "$KCPW" clients -r master | python3 -I -c "$LIVE_ADDRESS_PY" 2>/dev/null)"; rc2=$?
      where3="$(kc_get "$KCPW" clients -r cubebi | python3 -I -c "$LIVE_ADDRESS_PY" 2>/dev/null)"; rc3=$?
      if [ "$rc" -ne 0 ] || [ "$rc2" -ne 0 ] || [ "$rc3" -ne 0 ]; then bad "$KC4" "the realms or the clients of master or cubebi could not be read"
      elif [ -n "$where$where2$where3" ]; then bad "$KC4" "at:${where:+ realms$where}${where2:+ clients of master$where2}${where3:+ clients of cubebi$where3}"
      else ok "$KC4"; fi
    fi
    # The drift check (ADR 0023, task 1.2.2): realm cubebi as its scripts and the per-install values say.
    if ! exp="$(tree_records)" || [ -z "$exp" ]; then
      bad "$KR1" "this tree's realm scripts (keycloak/realm/) could not be read"
    else
      drift_check "$KR1" records "$exp" 'kc_get "$KCPW" realms/cubebi' 'kc_get "$KCPW" realms/master'
    fi
    drift_check "$KR2" realm "" 'kc_get "$KCPW" realms/cubebi' 'kc_get "$KCPW" identity-provider/instances -r cubebi' \
      'kc_get "$KCPW" groups -r cubebi' 'kc_get "$KCPW" roles -r cubebi'
    app="$(realm_env "$P-realm" CUBEBI_PUBLIC_URL)"
    secret="$(env_value KEYCLOAK_PLATFORM_CLIENT_SECRET)"
    if [ -z "$app" ]; then bad "$KR3" "the app's public URL (CUBEBI_PUBLIC_URL of $P-realm) could not be read"
    elif [ -z "$secret" ]; then bad "$KR3" "no KEYCLOAK_PLATFORM_CLIENT_SECRET in $ENV_FILE; nothing was compared"
    elif ! clients="$(kc_get "$KCPW" clients -r cubebi -q clientId=bi-platform)"; then bad "$KR3" "the client bi-platform could not be read"
    else
      cid="$(printf '%s' "$clients" | python3 -I -c 'import json,sys; c=json.load(sys.stdin); print(c[0]["id"] if len(c) == 1 else "")' 2>/dev/null)"
      KR8_CID="$cid"; KR8_CLIENTS="$clients"
      if [ -z "$cid" ]; then
        check "$KR3" "$(printf '%s\n----\n[]' "$clients" | VERIFY_CLIENT_SECRET="$secret" realm_drift client "$app")" OK
      elif ! scope="$(kc_get "$KCPW" "clients/$cid/scope-mappings/realm" -r cubebi)"; then
        bad "$KR3" "the scope of bi-platform could not be read, so nothing was compared"
      else
        check "$KR3" "$(printf '%s\n----\n%s' "$clients" "$scope" | VERIFY_CLIENT_SECRET="$secret" realm_drift client "$app")" OK
      fi
    fi
    unset secret clients
    # Plan 1.3 package 2 step 10: the session settings and the client's scopes, with the client read for KR3.
    if [ -z "${KR8_CID:-}" ]; then bad "$KR8" "the client bi-platform could not be read, so nothing was compared"
    else
      drift_check "$KR8" sessions "" 'kc_get "$KCPW" realms/cubebi' 'printf "%s" "$KR8_CLIENTS"' \
        'kc_get "$KCPW" "clients/$KR8_CID/default-client-scopes" -r cubebi' \
        'kc_get "$KCPW" "clients/$KR8_CID/optional-client-scopes" -r cubebi' \
        'kc_get "$KCPW" "clients/$KR8_CID/offline-session-count" -r cubebi'
    fi
    unset KR8_CID KR8_CLIENTS
    drift_check "$KR4" profile "" 'kc_get "$KCPW" users/profile -r cubebi'
    # Package 4 of the 1.2 plan: the security settings, the clients (no direct grant), and on a copy the demo users.
    # The security settings and (plan 1.7 package 3) the events settings share one read of realm cubebi, so the new check
    # adds no sign-in to master. A failed read fails both, with nothing compared.
    if ! KR_REALM="$(kc_get "$KCPW" realms/cubebi)"; then
      bad "$KR5" "a read through kcadm.sh in $P-keycloak failed, so nothing was compared"
      bad "$KR12" "a read through kcadm.sh in $P-keycloak failed, so nothing was compared"
    else
      drift_check "$KR5" security "" 'printf "%s" "$KR_REALM"' 'kc_get "$KCPW" authentication/flows/browser/executions -r cubebi'
      if ! exp="$(tree_records)" || [ -z "$exp" ]; then
        bad "$KR12" "this tree's realm scripts (keycloak/realm/) could not be read"
      else
        drift_check "$KR12" events "$exp" 'printf "%s" "$KR_REALM"'
      fi
    fi
    unset KR_REALM
    drift_check "$KR6" clients "" 'kc_get "$KCPW" clients -r cubebi'
    first_admin_check "$KCPW" "$KR9"
    first_admin_group_check "$KCPW" "$KR10"
    first_admin_role_check "$KCPW" "$KR11"
    if [ "$P" != cubebi ]; then
      if ! fid="$(kc_get "$KCPW" groups -r cubebi -q search=finance -q exact=true --fields id --format csv --noquotes)" ||
        [ -z "$fid" ] || [ "$(printf '%s\n' "$fid" | wc -l)" -ne 1 ]; then
        bad "$KR7" "the group finance of realm cubebi could not be read, so nothing was compared"
      elif ! acid="$(all_countries_gid "$KCPW")" || [[ ! "$acid" =~ ^[0-9a-f-]{36}$ ]]; then
        bad "$KR7" "the group all-countries of realm cubebi could not be read, so nothing was compared"
      else
        drift_check "$KR7" demo "" 'kc_get "$KCPW" users -r cubebi -q search=demo- -q briefRepresentation=false -q max=1000' \
          'kc_get "$KCPW" "groups/$fid/members" -r cubebi -q max=1000' 'kc_get "$KCPW" "groups/$acid/members" -r cubebi -q max=1000' \
          'kc_get "$KCPW" roles/admin/users -r cubebi -q max=1000' \
          'kc_get "$KCPW" roles/developer/users -r cubebi -q max=1000' 'kc_get "$KCPW" roles/explorer/users -r cubebi -q max=1000' \
          'kc_get "$KCPW" roles/viewer/users -r cubebi -q max=1000'
      fi
    fi
  fi
  unset KCPW
  # Privileges: each role authenticates and is then refused the other's database (not mistaken for a failed sign-in).
  kcdb="$(env_value KEYCLOAK_DB_PASSWORD)"; appdb="$(env_value APP_DB_PASSWORD)"
  if [ -z "$kcdb" ] || [ -z "$appdb" ]; then
    bad "$KC2" "KEYCLOAK_DB_PASSWORD or APP_DB_PASSWORD is missing from $ENV_FILE; nothing was sent"
  else
    # Through the network name db: inside the container the image trusts 127.0.0.1 without a password.
    r1="$(PGPASSWORD="$kcdb" docker exec -e PGPASSWORD "$P-db" psql -X -h db -U keycloak -d bi_app -Atc 'select 1' 2>&1)"
    r2="$(PGPASSWORD="$appdb" docker exec -e PGPASSWORD "$P-db" psql -X -h db -U bi_app -d keycloak -Atc 'select 1' 2>&1)"
    case "$r1|$r2" in
      *"permission denied for database"*"|"*"permission denied for database"*) ok "$KC2" ;;
      *) bad "$KC2" "keycloak on bi_app: $(printf '%s' "$r1" | head -n 1); bi_app on keycloak: $(printf '%s' "$r2" | head -n 1)" ;;
    esac
  fi
  unset kcdb appdb
  # Rule 1: every secret value of the env file, in the whole log of each container (one-shot ones included).
  # The session key must be among the values searched (plan 1.3 package 1): an env file without it fails the check.
  if ! values="$(secret_values)" || [ -z "$values" ]; then
    bad "$KC3" "the env file $ENV_FILE could not be read or holds no secret"
  elif [ -z "$(env_value CUBEBI_SESSION_KEY)" ]; then
    bad "$KC3" "the env file $ENV_FILE has no CUBEBI_SESSION_KEY, so the logs were not searched for it"
  else
    wrong=""
    for c in "$P-db" "$P-db-setup" "$P-realm" "$P-keycloak" "$P-proxy" "$P-platform"; do
      if ! logs="$(docker logs "$c" 2>&1)"; then wrong="$wrong $c: its log could not be read;"; continue; fi
      n="$(printf '%s\n' "$logs" | leak_count "$values")"
      [ "$n" = 0 ] || wrong="$wrong $c: $n line(s) hold a secret;"
    done
    if [ -z "$wrong" ]; then ok "$KC3"; else bad "$KC3" "$wrong"; fi
  fi
  unset values logs
fi
# A database whose ACL was never set (datacl NULL) has the default one, in which PUBLIC may connect: it is counted
# through acldefault, never as no privilege (G1 review of package 1, S3).
check "$P-keycloak's database keycloak is owned by keycloak, and PUBLIC has no privilege on it" \
  "$(docker exec "$P-db" psql -X -U cubebi_admin -d postgres -Atc "select pg_get_userbyid(datdba) || '/' || (select count(*) from aclexplode(coalesce(datacl, acldefault('d', datdba))) a where a.grantee = 0) from pg_database where datname = 'keycloak'" 2>/dev/null)" "keycloak/0"

# The sign-in listener (18450): the path guard, then only the sign-in allow-list; everything else is the proxy's 404.
mapfile -t hostile < <(hostile_paths cubebi)
wrong="$(refusals "$B" 404 "$PROXY_404" "" "${hostile[@]}")"
if [ -z "$wrong" ]; then ok "${#hostile[@]} hostile spellings on $B_HOSTPORT are the proxy's own 404"; else bad "${#hostile[@]} hostile spellings on $B_HOSTPORT are the proxy's own 404" "got:$wrong"; fi
# shellcheck disable=SC2086
wrong="$(refusals "$B" 404 "$PROXY_404" "" $SIGNIN_REFUSED)"
n=$(printf '%s\n' $SIGNIN_REFUSED | grep -c .)
if [ -z "$wrong" ]; then ok "$n paths outside the sign-in allow-list (the console, master, the token endpoint, the account page) are the proxy's 404 on $B_HOSTPORT"
else bad "$n paths outside the sign-in allow-list (the console, master, the token endpoint, the account page) are the proxy's 404 on $B_HOSTPORT" "got:$wrong"; fi
out="$(answer "$B/auth/realms/cubebi/protocol/openid-connect/auth?client_id=verify-sh")"
heads signin -H "Host: $B_HOSTPORT" "$B/auth/realms/cubebi/protocol/openid-connect/auth?client_id=verify-sh"
check "the sign-in endpoint of realm cubebi is forwarded to Keycloak (its answer, not the proxy's)" \
  "$([ "$out" != "$PROXY_404 404" ] && [ "$(hv signin Content-Security-Policy)" != "$CSP" ] && [ -n "$(hv signin Content-Security-Policy)" ] && echo yes || echo no)" yes
# /auth answers only on the one address (plan 1.3 package 0): on any other accepted name the proxy's own 403, so no
# Keycloak cookie is ever set for localhost.
wrong=""
for h in "localhost:$B_PORT" LOCALHOST 127.0.0.1 "127.0.0.1:$((B_PORT + 1))" "[::1]:$B_PORT"; do
  got="$(refusals "$B" 403 "$PROXY_403" "$h" /auth/realms/cubebi/protocol/openid-connect/auth /auth/resources/x/login/keycloak.v2/x.css)"
  [ -z "$got" ] || wrong="$wrong [$h]$got"
done
AU="on $B_HOSTPORT only: /auth on localhost:port, LOCALHOST, 127.0.0.1, another port and [::1]:port is the proxy's 403"
if [ -z "$wrong" ]; then ok "$AU"; else bad "$AU" "got:$wrong"; fi
# Keycloak's redirect-URI check for bi-platform (plan 1.3 package 0): the registered URI ($B/api/auth/callback) is
# accepted (200, the sign-in form), the same path on another port of 127.0.0.1, without a port, and on localhost are
# refused with "Invalid parameter: redirect_uri" and no redirect (its loopback rule drops only the requested URI's
# port before a second comparison, so an explicit registered port is never matched by another). Each is a GET on the
# allow-listed authorization endpoint; a refused one creates no session.
# authz <redirect_uri>: "<status> <redirect or -> <invalid?>" of one authorization request of bi-platform.
authz() {
  local ru out
  ru="$(python3 -I -c "import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1], safe=''))" "$1" 2>/dev/null)"
  out="$(curl -s --max-time 30 -w '\n%{http_code} %{redirect_url}' "$B/auth/realms/cubebi/protocol/openid-connect/auth?client_id=bi-platform&response_type=code&scope=openid&redirect_uri=$ru&code_challenge=verify-sh-code-challenge-0123456789abcdefghijkl&code_challenge_method=S256&state=verify-sh&nonce=verify-sh" 2>/dev/null)"
  printf '%s %s' "$(printf '%s' "$out" | tail -n 1 | awk '{ print $1, ($2 == "" ? "-" : $2) }')" \
    "$(case "$out" in *"Invalid parameter: redirect_uri"*) echo invalid ;; *) echo - ;; esac)"
}
RU="Keycloak accepts bi-platform's redirect URI $B/api/auth/callback and refuses it on another port of 127.0.0.1, without a port and on localhost (Invalid parameter: redirect_uri, no redirect)"
got="$(authz "$B/api/auth/callback")"
case "$got" in
  "200 - -")
    wrong=""
    for u in "http://127.0.0.1:$((B_PORT + 1))/api/auth/callback" "http://127.0.0.1/api/auth/callback" \
      "http://localhost:$B_PORT/api/auth/callback"; do
      got="$(authz "$u")"; [ "$got" = "400 - invalid" ] || wrong="$wrong [$u: $got]"
    done
    if [ -z "$wrong" ]; then ok "$RU"; else bad "$RU" "got:$wrong"; fi ;;
  *) bad "$RU" "the registered redirect URI was not accepted (got '$got', not '200 - -'), so the refusals prove nothing" ;;
esac

# The admin listener (18456): only Host 127.0.0.1:<port>; then the guard and the console's allow-list.
wrong=""
for h in "attacker.example:$A_PORT" "localhost:$A_PORT" localhost LOCALHOST 127.0.0.1 "127.0.0.1:$B_PORT" "[::1]:$A_PORT" \
  "127.0.0.2:$A_PORT" "$P-proxy:$A_PORT" -; do
  got="$(refusals "$A" 403 "$PROXY_403" "$h" /auth/admin/ /auth/realms/master/protocol/openid-connect/auth)"
  [ -z "$got" ] || wrong="$wrong [$h]$got"
done
if [ -z "$wrong" ]; then ok "on $A_HOSTPORT a foreign Host, localhost, another port and a missing Host are the proxy's 403"
else bad "on $A_HOSTPORT a foreign Host, localhost, another port and a missing Host are the proxy's 403" "got:$wrong"; fi
mapfile -t hostile < <(hostile_paths master)
wrong="$(refusals "$A" 404 "$PROXY_404" "" "${hostile[@]}")"
if [ -z "$wrong" ]; then ok "${#hostile[@]} hostile spellings on $A_HOSTPORT are the proxy's own 404"; else bad "${#hostile[@]} hostile spellings on $A_HOSTPORT are the proxy's own 404" "got:$wrong"; fi
# shellcheck disable=SC2086
wrong="$(refusals "$A" 404 "$PROXY_404" "" $CONSOLE_REFUSED)"
n=$(printf '%s\n' $CONSOLE_REFUSED | grep -c .)
if [ -z "$wrong" ]; then ok "$n paths outside the console (the app, /api/health, /internal, realm cubebi) are the proxy's 404 on $A_HOSTPORT"
else bad "$n paths outside the console (the app, /api/health, /internal, realm cubebi) are the proxy's 404 on $A_HOSTPORT" "got:$wrong"; fi
out="$(answer "$A/auth/admin/master/console/")"
check "the admin console answers on $A_HOSTPORT (200, Keycloak's page)" \
  "$(case "$out" in *"$PROXY_404 404") echo proxy ;; *" 200") echo 200 ;; *) echo "${out##* }" ;; esac)" 200

# The forwarding headers a client sets are not passed to Keycloak (G1 review of package 1, S1), and neither is an
# upgrade offer (h2c or WebSocket): /auth/admin/ on the admin listener answers the same redirect with each of them set
# as without. Keycloak trusts X-Forwarded-* from the proxy, so a header passed on would change its answer (a 404).
fwd_answer() { curl -s --max-time 30 -o /dev/null -w '%{http_code} %{redirect_url}' "$@" "$A/auth/admin/" 2>/dev/null; }
FWD="/auth/admin/ on $A_HOSTPORT answers the same redirect with a client's X-Forwarded-Port, -Prefix, -Ssl, Forwarded or an upgrade offer"
fwd_base="$(fwd_answer)"
wrong=""
for h in "X-Forwarded-Port: 9999" "X-Forwarded-Port: $B_PORT" "X-Forwarded-Prefix: /evil" "X-Forwarded-Ssl: on" \
  "Forwarded: for=192.0.2.1;host=evil.example;proto=https"; do
  got="$(fwd_answer -H "$h")"; [ "$got" = "$fwd_base" ] || wrong="$wrong [$h: $got]"
done
got="$(fwd_answer -H 'Connection: Upgrade, HTTP2-Settings' -H 'Upgrade: h2c' -H 'HTTP2-Settings: AAMAAABkAAQCAAAAAAIAAAAA')"
[ "$got" = "$fwd_base" ] || wrong="$wrong [Upgrade: h2c: $got]"
got="$(fwd_answer -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dmVyaWZ5LXNoLWtleS0wMDE=')"
[ "$got" = "$fwd_base" ] || wrong="$wrong [Upgrade: websocket: $got]"
if [ "${fwd_base%% *}" != 302 ]; then bad "$FWD" "without them it answered '$fwd_base', not a 302"
elif [ -z "$wrong" ]; then ok "$FWD"
else bad "$FWD" "without them: $fwd_base; with:$wrong"; fi

# HTTP/1.1 only on both listeners (G1 review of package 1, notes): HTTP/2 with prior knowledge is not answered as
# HTTP/2, and an h2c upgrade offer is answered as HTTP/1.1 (curl prints the version it got; 0 when nothing was).
wrong=""
for u in "$B/" "$B/auth/realms/cubebi/protocol/openid-connect/auth" "$A/auth/admin/"; do
  pk="$(curl -s --max-time 30 -o /dev/null --http2-prior-knowledge -w '%{http_version}' "$u" 2>/dev/null)"
  up="$(curl -s --max-time 30 -o /dev/null --http2 -w '%{http_version}' "$u" 2>/dev/null)"
  [ "$pk" != 2 ] && [ "$up" = 1.1 ] || wrong="$wrong [$u: prior knowledge ${pk:-none}, h2c offer ${up:-none}]"
done
if [ -z "$wrong" ]; then ok "both listeners speak HTTP/1.1 only (HTTP/2 prior knowledge and an h2c upgrade are not answered as HTTP/2)"
else bad "both listeners speak HTTP/1.1 only (HTTP/2 prior knowledge and an h2c upgrade are not answered as HTTP/2)" "$wrong"; fi

# master's login page through the admin listener; a login resource it names must answer 200 on the sign-in listener
# with the same content (review pass 2, S4: Caddy's matching is checked, not assumed).
CHALLENGE="verify-sh-code-challenge-0123456789abcdefghijkl"
LOGIN="/auth/realms/master/protocol/openid-connect/auth?client_id=security-admin-console&redirect_uri=$(python3 -I -c "import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1], safe=''))" "$A/auth/admin/master/console/")&response_type=code&scope=openid&code_challenge=$CHALLENGE&code_challenge_method=S256&state=verify-sh&nonce=verify-sh"
login_body="$(curl -s --max-time 30 "$A$LOGIN")"
heads login "$A$LOGIN"
resource="$(printf '%s' "$login_body" | grep -oE '/auth/resources/[A-Za-z0-9._-]+/login/[A-Za-z0-9._/-]+\.css' | head -n 1)"
if [ "$(status_of login)" != 200 ] || [ -z "$resource" ]; then
  bad "a login resource of master's login page answers 200 on $B_HOSTPORT with Keycloak's content" \
    "master's login page answered $(status_of login) on $A_HOSTPORT, or names no stylesheet under /auth/resources/<version>/login/"
else
  r_admin="$(curl -s --max-time 30 "$A$resource" | sha256sum | cut -c1-64)"
  r_signin="$(curl -s --max-time 30 -o /dev/null -w '%{http_code}' "$B$resource") $(curl -s --max-time 30 "$B$resource" | sha256sum | cut -c1-64)"
  check "a login resource of master's login page ($resource) answers 200 on $B_HOSTPORT with Keycloak's content" "$r_signin" "200 $r_admin"
fi

# The header rules for /auth, per header (step 10): compared with Keycloak's own answer to the same request.
heads static "$B${resource:-/auth/resources/none/login/none.css}"
heads json "$A/auth/realms/master/protocol/openid-connect/certs"
wrong=""
for spec in "login|$LOGIN" "static|${resource:-/auth/resources/none/login/none.css}" "json|/auth/realms/master/protocol/openid-connect/certs"; do
  name="${spec%%|*}"; path="${spec#*|}"
  [ "$(status_of "$name")" = 200 ] || { wrong="$wrong [$name: status $(status_of "$name")]"; continue; }
  r="$(header_rules "${HDR[$name]}" "$(kc_direct "$path" | sed '/^\r\{0,1\}$/q')")"
  [ "$r" = OK ] || wrong="$wrong [$name: $r]"
done
if [ -z "$wrong" ]; then ok "the /auth header rules hold per header on a login page, a static file and a JSON answer (Keycloak's own kept, the rest set, nosniff, no Strict-Transport-Security)"
else bad "the /auth header rules hold per header on a login page, a static file and a JSON answer (Keycloak's own kept, the rest set, nosniff, no Strict-Transport-Security)" "$wrong"; fi
heads p404s "$B/auth/admin/"
heads p404a "$A/auth/realms/cubebi/account"
heads p403a -H "Host: localhost:$A_PORT" "$A/auth/admin/"
wrong=""
for f in p404s p404a p403a; do
  p="$(printf '%s\n' "${HDR[$f]}" | header_problems)"; [ -z "$p" ] || wrong="$wrong [$f: $p]"
done
if [ -z "$wrong" ]; then ok "the proxy's own 404 and 403 under /auth and on $A_HOSTPORT carry exactly the four headers"
else bad "the proxy's own 404 and 403 under /auth and on $A_HOSTPORT carry exactly the four headers" "$wrong"; fi

# No access log (a logout URL can carry an id_token_hint): a marked request on each listener is not in the proxy's log.
marker="verify-no-access-log-$$-$RANDOM"
curl -s --max-time 30 -o /dev/null "$B/auth/realms/cubebi/protocol/openid-connect/logout?$marker=1"
curl -s --max-time 30 -o /dev/null "$A/auth/$marker"
sleep 1
if ! plog="$(docker logs --since 120s "$P-proxy" 2>&1)"; then bad "the proxy writes no access log" "its log could not be read"
else check "the proxy writes no access log (two marked requests are not in its log)" "$(printf '%s\n' "$plog" | grep -cF "$marker" || true)" 0; fi

echo "Sign-in (plan 1.3 package 2; none of these signs in)"
# The headers of each answer stay in shell variables (curl -D - -o /dev/null); no request carries a cookie of a real
# session, and none of them writes anything: the sign-in state is a sealed cookie, so GET /api/auth/login writes no row.
SI1="GET /api/auth/login: 302 to realm cubebi's authorization endpoint with exactly the parameters (PKCE S256, max_age 36000, no prompt), no-store, and only the sealed sign-in cookie (HttpOnly, Secure, SameSite=Lax, Path=/api/auth, Max-Age at most 600)"
l1="$(curl -s --max-time 30 -o /dev/null -D - "$B/api/auth/login" 2>/dev/null | signin_answer login "$B")"
l2="$(curl -s --max-time 30 -o /dev/null -D - "$B/api/auth/login" 2>/dev/null | signin_answer login "$B")"
case "$l1" in OK*) ok "$SI1" ;; *) bad "$SI1" "$l1" ;; esac
SI2="two sign-ins started one after the other differ in state and in the PKCE challenge"
read -r _ s1 c1 <<<"$l1"; read -r _ s2 c2 <<<"$l2"
if [ "${l1%% *}" = OK ] && [ "${l2%% *}" = OK ] && [ "$s1" != "$s2" ] && [ "$c1" != "$c2" ]; then ok "$SI2"
else bad "$SI2" "first: $l1; second: $l2"; fi
check "GET /api/auth/login with Host localhost:$B_PORT (sent to 127.0.0.1): 302 to the same path and query on $B, nothing set" \
  "$(curl -s --max-time 30 -o /dev/null -D - -H "Host: localhost:$B_PORT" "$B/api/auth/login?return_to=%23%2Freports" 2>/dev/null |
    signin_answer redirect "$B" "$B/api/auth/login?return_to=%23%2Freports")" OK
check "GET /api/auth/callback without a sign-in cookie, with a made-up code and state: 302 to $B/#/sign-in?error=state, no session" \
  "$(curl -s --max-time 30 -o /dev/null -D - "$B/api/auth/callback?code=verify-sh-made-up&state=verify-sh-made-up" 2>/dev/null |
    signin_answer callback "$B")" OK
me_answers=""
for c in "" "cubebi_session=$ME_MADE_UP_1" "cubebi_session=$ME_MADE_UP_1; cubebi_session=$ME_MADE_UP_2"; do
  me_answers="$me_answers $(curl -s --max-time 30 -w ' %{http_code}' ${c:+-H "Cookie: $c"} "$B/api/me" 2>/dev/null)"
done
check "GET /api/me without a cookie, with a made-up one (43 base64url characters, so it is looked up) and with two: 401 Not signed in" "$me_answers" \
  ' {"error":"Not signed in"} 401 {"error":"Not signed in"} 401 {"error":"Not signed in"} 401'
check "POST /api/auth/logout without a session: 401 (nothing to end; rule 8)" \
  "$(curl -s --max-time 30 -w ' %{http_code}' -X POST -H "Origin: $B" "$B/api/auth/logout" 2>/dev/null)" '{"error":"Not signed in"} 401'
check "realm cubebi's discovery document (read inside the network) against the platform's endpoint table, row by row; the platform's Keycloak addresses" \
  "$(inside_platform discovery "$B")" OK
check "Keycloak accepts the platform's client secret: a token request with a made-up code answers invalid_grant (not invalid_client)" \
  "$(inside_platform probe "$B")" "400 invalid_grant"

echo "Cube's SQL protocol: closed (plan 1.4 package 3, ADR 0029)"
# The SQL API's former host port: 18454 on the live stack, 18554+10N on slot N's copy (reserved, unused).
if [ "$P" = cubebi ]; then SQL_HOST_PORT=18454; else SQL_HOST_PORT="$(slot_port "$SLOT" 18554)"; fi
hook_before="$(cube_log_count "$P-cube" "$HOOK_REFUSAL")"
check_sql_protocol
# Cube writes one line with the hook's text per refused sign-in; allow a moment for the log to catch up. The number
# expected is the number of sign-ins Cube refused above (three, or two when the env file was refused).
HL="Cube's log names cube.js's checkSqlAuth for those refusals (at least $SQL_REFUSED more lines with its text since the sign-ins, one per refusal; a count only)"
if ! [[ "$hook_before" =~ ^[0-9]+$ ]]; then
  bad "$HL" "the log of $P-cube could not be read before the sign-ins"
elif [ "$SQL_REFUSED" = 0 ]; then
  bad "$HL" "Cube refused none of the sign-ins above, so there is no refusal to find in its log"
else
  hook_after=""
  for _ in $(seq 1 10); do
    hook_after="$(cube_log_count "$P-cube" "$HOOK_REFUSAL")"
    [[ "$hook_after" =~ ^[0-9]+$ ]] && [ "$hook_after" -ge $((hook_before + SQL_REFUSED)) ] && break
    sleep 1
  done
  if [[ "$hook_after" =~ ^[0-9]+$ ]] && [ "$hook_after" -ge $((hook_before + SQL_REFUSED)) ]; then ok "$HL"
  else bad "$HL" "lines with its text: ${hook_before} before, ${hook_after:-unreadable} after"; fi
fi
gen_cube="$(cube_log_count "$P-cube" "$GENERATED_PW")"; gen_refresh="$(cube_log_count "$P-cube-refresh" "$GENERATED_PW")"
check "the logs of $P-cube and $P-cube-refresh since their start hold no generated SQL password and no default SQL user warning (counts only)" \
  "${gen_cube:-unreadable}/${gen_refresh:-unreadable}" "0/0"
unset gen_cube gen_refresh
if sockets="$(read_sockets)" && [ -n "$sockets" ]; then
  sql_listeners="$(printf '%s\n' "$sockets" | awk '{print $4}' | grep -cE -- ":$SQL_HOST_PORT\$")"
else
  sql_listeners="unreadable (ss -Hltn failed or listed nothing)"
fi
unset sockets
check "nothing listens at the SQL API's former port $SQL_HOST_PORT (any address), and $P-cube publishes only 4000/tcp" \
  "$sql_listeners|$(docker inspect -f '{{range $p, $b := .NetworkSettings.Ports}}{{if $b}}{{$p}} {{end}}{{end}}' "$P-cube" 2>/dev/null)" "0|4000/tcp "
check "$P-cube's environment sets no CUBEJS_SQL_USER, CUBEJS_SQL_PASSWORD or CUBEJS_SQL_SUPER_USER, and does set CUBEJS_PG_SQL_PORT (the proof it was read; names only)" \
  "$(sql_env_answer)" "0 1"
check "the running cube.js of $P-cube defines checkSqlAuth, which refuses, and no checkAuth (hard rule 3)" \
  "$(docker exec "$P-cube" node -e "const c = require('/cube/conf/cube.js'); Promise.resolve().then(() => c.checkSqlAuth({}, 'cube', 'verify-sh-made-up')).then(() => 'accepted', () => 'refused').then((r) => console.log(typeof c.checkSqlAuth + '/' + typeof c.checkAuth + '/' + r))" 2>/dev/null)" \
  "function/undefined/refused"
# The join-condition rule of the running queryRewrite (G1 pass 2 S1, D-1.4-e), called inside $P-cube on four queries
# shaped as the gateway hands cubesql's subquery joins to it (the condition parsed as [cube, "return `<sql>`"]): cost
# only in the condition (refused: not named elsewhere), the key country named by the query (passed, the same object),
# cost named and masked as well (refused as masked), and a join without a condition (refused: unreadable). cubesql
# 1.8.35 never sends a measure in a join condition (the access checks above), so this call is the stack's proof for a
# masked member there; a key named only in the condition it does send, and the authorisation test matrix (kind g,
# tests/api/access-matrix.mjs) pins those refusals through cubesql.
JOIN_HOOK_JS="$(cat <<'JS'
const c = require("/cube/conf/cube.js");
const on = (sql) => ({ cubeName: "sales", name: "on", expressionName: "on", expression: ["sales", "return `" + sql + "`"] });
const join = (o) => ({ sql: "SELECT 1", alias: "t", joinType: "INNER", on: o });
const masked = [{ member: "sales.cost" }, { member: "sales.gross_profit" }, { member: "sales.gross_margin" }];
const cases = [
  { measures: ["sales.revenue"], dimensions: ["sales.country"], subqueryJoins: [join(on('${sales.country} = "t"."country" AND ${sales.cost} > "t"."n"'))] },
  { measures: ["sales.revenue"], dimensions: ["sales.country"], subqueryJoins: [join(on('${sales.country} = "t"."country"'))], maskedMembers: masked },
  { measures: ["sales.revenue", "sales.cost"], dimensions: ["sales.country"], subqueryJoins: [join(on('${sales.cost} > "t"."n"'))], maskedMembers: masked },
  { measures: ["sales.revenue"], dimensions: ["sales.country"], subqueryJoins: [join(undefined)] },
];
const kind = (m) => /join condition/.test(m) ? "join" : /masked member/.test(m) ? "masked" : /could not be read/.test(m) ? "unreadable" : "other";
(async () => {
  const out = [];
  for (const q of cases) {
    try { out.push((await c.queryRewrite(q, { securityContext: { sub: "apitest-verify-hook" } })) === q ? "passed" : "changed"); }
    catch (e) { out.push(kind(String(e && e.message))); }
  }
  console.log(out.join("/"));
})();
JS
)"
check "the running queryRewrite of $P-cube refuses a join condition naming a member the query names nowhere else, passes a join on a member it names, refuses one on a masked member as masked and one without a condition (G1 pass 2 S1)" \
  "$(printf '%s' "$JOIN_HOOK_JS" | docker exec -i "$P-cube" node - 2>/dev/null)" "join/passed/masked/unreadable"
unset JOIN_HOOK_JS


echo "Query log (read in $P-db through psql)"
# This script's queries are sent from inside $P-platform with its own token (cube_inside), so Cube's hook records them
# with user_sub cubebi-verify. Rows newer than the id read before the queries must include some with that subject.
LQ="queries made by this script were recorded, with user_sub cubebi-verify"
if [ -z "$before" ]; then
  bad "$LQ" "the query log could not be read before the queries"
else
  logged=0
  for _ in $(seq 1 10); do
    logged="$(qlog_sql "select count(*) from public.query_log where id > $before and user_sub = 'cubebi-verify'")"
    [[ "$logged" =~ ^[1-9][0-9]*$ ]] && break
    sleep 1
  done
  if [[ "$logged" =~ ^[1-9][0-9]*$ ]]; then ok "$LQ ($logged rows)"; else bad "$LQ" "found ${logged:-no readable count}"; fi
fi

# Failures must be recorded too, one row per request. Each request carries its own x-request-id, which Cube keeps as the
# request id (it may add "-span-N"), so rows are found by it; each must have user_sub cubebi-verify.
RID="verify-$(date +%s)-$$"
cube_inside GET load '{}' "$RID-rest" >/dev/null
cube_inside POST cubesql '{"query":"SELECT no_such_column FROM sales"}' "$RID-sql" >/dev/null
cube_inside GET load '{"measures":["orders.count"]}' "$RID-hidden" >/dev/null
# rows_for <name>: "<rows>:<statuses>:<subjects>" of this run's request <name> (RID holds only [a-z0-9-]).
rows_for() {
  qlog_sql "select count(*) || ':' || coalesce(string_agg(distinct status, ',' order by status), '') || ':' ||
      coalesce(string_agg(distinct coalesce(user_sub, 'none'), ',' order by coalesce(user_sub, 'none')), '')
    from public.query_log where request_id ~ '^$RID-$1(-span-[0-9]+)?\$'"
}
for _ in $(seq 1 10); do
  [ "$(rows_for rest)" != "0::" ] && [ "$(rows_for sql)" != "0::" ] && [ "$(rows_for hidden)" != "0::" ] && break
  sleep 1
done
sleep 3   # let a late second event for the same request arrive, if there is one
check "a failing REST query is recorded once, as an error, with user_sub cubebi-verify" "$(rows_for rest)" "1:error:cubebi-verify"
check "a failing SQL statement is recorded once, as an error, with user_sub cubebi-verify" "$(rows_for sql)" "1:error:cubebi-verify"
check "a request Cube reports twice is recorded once, as an error, with user_sub cubebi-verify" "$(rows_for hidden)" "1:error:cubebi-verify"

echo "Isolation"
agent_peers=""
if ai_status=$(scripts/verify-egress.sh); then
  ok "$ai_status"
  if [ "$ai_status" != "AI overlay absent" ]; then
    # Cube and platform also have peers on the verified private agent network.
    agent_peers=$(docker network inspect -f '{{range .Containers}}{{.IPv4Address}} {{end}}' "${P}_agent-local")
  fi
else
  bad "optional AI overlay networking and CONNECT refusal"
fi
for c in "$P-cube" "$P-cube-refresh"; do
  check "$c telemetry is off" "$(docker exec "$c" printenv CUBEJS_TELEMETRY 2>/dev/null)" false
done
check "$P-cubestore telemetry is off" "$(docker exec "$P-cubestore" printenv CUBESTORE_TELEMETRY 2>/dev/null)" false
for c in $CONTAINERS; do
  out=$(docker exec "$c" cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | python3 -I -c "
import sys, ipaddress, socket, struct
lines = sys.stdin.read().splitlines()
if not lines:
    print('unreadable'); sys.exit()
net = ipaddress.ip_network('$SUBNET'); outside = set()
peers = {ipaddress.ip_interface(cidr).ip for cidr in sys.argv[1].split()} if sys.argv[2] in ('$P-cube', '$P-platform') else set()
for l in lines:
    p = l.split()
    if len(p) < 4 or p[0] == 'sl' or p[3] != '01':   # 01 = established
        continue
    h, port = p[2].split(':')
    if len(h) == 8:
        ip = socket.inet_ntoa(struct.pack('<I', int(h, 16)))
    else:
        b = bytes.fromhex(h)   # four 32-bit words, each in host byte order
        v6 = ipaddress.IPv6Address(b''.join(b[i:i + 4][::-1] for i in range(0, 16, 4)))
        ip = str(v6.ipv4_mapped or v6)
    a = ipaddress.ip_address(ip)
    if a.is_loopback or a in peers or (a.version == 4 and a in net):
        continue
    outside.add(f'{ip}:{int(port, 16)}')
print(','.join(sorted(outside)) or 'none')" "$agent_peers" "$c")
  check "$c has no open connection outside its stack networks (snapshot)" "$out" none
done
published=$(docker ps --filter "name=^$P-" --format '{{.Ports}}' | tr ',' '\n' | grep -- '->' | grep -vc '127.0.0.1:')
check "every published port is bound to localhost only" "$published" 0
socket_check

echo "Sample data"
fp=$(sample_fingerprint)
if [ -z "$fp" ]; then
  bad "sample warehouse is readable"
elif [ "$fp" = "$REFERENCE_FP" ]; then
  ok "sample warehouse is identical to the reference dataset (anchor 2026-12-02)"
elif [ "${CUBEBI_EXPECT_REFERENCE:-0}" = 1 ]; then
  # Set by the rehearsal, which seeds with the reference anchor: a mismatch there means the
  # dataset no longer reproduces (for example after a Postgres image change or a seed edit).
  bad "sample warehouse is identical to the reference dataset (anchor 2026-12-02)" "got $fp"
else
  ok "sample warehouse is readable"
  info "fingerprint $fp"
  info "differs from the reference dataset; expected unless SEED_ANCHOR_DATE=2026-12-02 was set at first start"
fi

summary
