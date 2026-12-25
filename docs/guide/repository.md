# Repository layout

CubeBI is a monorepo. Each top-level folder is one deployable part or one area of work. Which file inside the platform
service and the web client holds what is in the [developer guide](/guide/developer), and the requests the service answers are
in the [HTTP API](/reference/http-api). See [configuration](/reference/configuration) for the running stack and the
[test and tooling reference](/reference/testing) for test slots and scripts.

```
cube/            Cube Core config (cube.js) and semantic model (model/cubes, model/views)
db/init/         Postgres first-run scripts: roles, databases, sample warehouse (bi_app is left empty)
db/setup/        cubebi-db-setup, run at every start: Keycloak's role and database, and the read role cubebi_ops
keycloak/        The image of cubebi-keycloak, the sign-in service. realm/ holds the numbered realm scripts and the driver that
                 applies them, the one-shot cubebi-realm (ADR 0022, ADR 0023)
platform/        Platform service (TypeScript): the API, the Cube proxy and the query-log receiver (cubebi-platform).
                 migrations/ holds the schema of bi_app, applied by the one-shot cubebi-migrate (ADR 0020)
web/             React client (Vite); no server code. Built and served by the proxy image
proxy/           cubebi-proxy (Caddy): Dockerfile, Caddyfile and entry script; the single entry (ADR 0021)
scripts/         Set up: init-env, seed-demo, seed-users. Check a stack: verify, rehearse-rebuild (a throwaway copy).
                 Tests: test-api, test-ui, test-restore-runbook, test-migrations, test-keycloak, test-realm, test-proxy.
                 Guards: agent-fingerprint, check-secrets, check-clean-merge. Shared: slots (names and ports per slot).
                 Other: builder-pool.py (coordinates OpenCode builders and test workers), fetch-cube-docs
tests/api/       API tests (Node's built-in test runner, no dependencies), run by scripts/test-api.sh
tests/ui/        The interface checks, run by scripts/test-ui.sh on a copy: pages/ (one file of checks per area), the browser
                 driver, its runner and its image's Dockerfile (Chromium over the DevTools pipe, no dependencies; ADR 0037)
tests/realm/     What scripts/test-realm.sh runs beside the realm: sign-in clients (oidc-flow.mjs, idp-flow.mjs) and a stand-in
                 for a second identity provider (idp-stub.mjs); no dependencies
tests/cube/      Tests of the hooks in cube/cube.js: the query log, the query rewrite, the SQL sign-in and the API scopes
                 (node --test, no dependencies)
tests/web/       Tests of the client that need no browser (node --test, no dependencies): its rules, its design tokens, and lists
                 it shares with the platform. Also the file and line references of the security page. fixtures/ holds the
                 cases that must fail
.github/         workflows: ci.yml (starts stacks and tests them; the file names its jobs) and deploy-docs.yml
docs/            This documentation site (VitePress), deployed to Cloudflare Pages:
                 guide, design, roadmap, decisions, history, runbooks, reference, research;
                 plans/ and history/reviews/ are kept in git but not published
AGENTS.md        Active Codex workflow and worktree rules
.codex/          Codex configuration and agent definitions
CLAUDE.md        Claude Code workflow, guard export and docs build. Other commands are in docs/reference/agent-commands.md
.claude/agents/  Sub-agent definitions: opus-builder (builds) and fable-reviewer (reviews)
README.md        What CubeBI is and how to start it
CONTRIBUTING.md  How to propose a change and run local checks
SECURITY.md      How to report a vulnerability
LICENSE          The Apache License 2.0
docker-compose.yml  The whole stack
```

## Conventions

- **New capabilities get their own top-level folder,** e.g. `integrations/<lakehouse>/` for data-lake
  connectors or `agent/` for the AI service. If it runs, it gets a service in `docker-compose.yml`.
- **Isolation:** containers, volumes, networks and images are prefixed `cubebi-`; ports are in the `1845x` range
  on `127.0.0.1`; the network stays on `10.246.10.0/24`.
- **Secrets** live only in `.env`, which is git-ignored. A new key goes into `.env.example`, without a
  value, and into `scripts/init-env.sh`, which creates it. Both in the same change.
- **Docs** go in `docs/`. A push to `main` that changes `docs/` redeploys the site automatically.
- **Process:** see [How we work](/guide/workflow).
