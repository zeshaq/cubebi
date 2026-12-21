# Repository layout

CubeBI is a monorepo. Each top-level folder is one deployable part or one area of work.

```
cube/            Cube Core config (cube.js) and semantic model (model/cubes, model/views)
db/init/         Postgres first-run scripts: roles, databases, sample warehouse (bi_app is left empty)
platform/        Platform service (TypeScript): the API, the Cube proxy and the query-log receiver (cubebi-platform).
                 migrations/ holds the schema of bi_app, applied by the one-shot cubebi-migrate (ADR 0020)
web/             React client (Vite); no server code. Built and served by the proxy image
proxy/           cubebi-proxy (Caddy): Dockerfile, Caddyfile and entry script; the single entry (ADR 0021)
scripts/         init-env, seed-demo, seed-users, verify, rehearse-rebuild, test-api, test-ui, test-restore-runbook,
                 test-migrations, test-keycloak, test-realm, fetch-cube-docs, agent-fingerprint and check-secrets (the
                 orchestrator's guards)
tests/api/       API tests (Node's built-in test runner, no dependencies), run by scripts/test-api.sh
tests/ui/        The interface checks, run by scripts/test-ui.sh on a copy: pages/ (one file of checks per area), the browser
                 driver, its runner and its image's Dockerfile (Chromium over the DevTools pipe, no dependencies; ADR 0037)
tests/realm/     The standard-flow sign-in client of scripts/test-realm.sh (oidc-flow.mjs, no dependencies)
tests/cube/      Tests of the query-log hook in cube/cube.js (node --test, no dependencies)
tests/web/       Tests of the client's design tokens (contrast, the CSS blocks), requireLabel, the dashboard's pure
                 parts (what a change sends, its error and retry rules, freshness) and Explore's (the stored query,
                 what a save sends, the suggested name, the search), the audit page's actions against the platform's, and
                 the security page's file:line references (security-refs.json holds the text each line must have); node
                 --test, no dependencies; fixtures/ holds the negative case
.github/         workflows: ci.yml (jobs stack: build, start, verify, migration tests and the scripts' self-tests;
                 api-sets and one api job per set of API programs, each on a stack of its own; restore and
                 restore-0007,
                 restore-keycloak: the restore runbook test, app, pre-0007 and Keycloak cases, each on a stack of its own;
                 keycloak: Keycloak and realm tests; idp: the proof with a second identity provider,
                 test-realm.sh --idp; static: platform checks, hook tests, web tests and the syntax of tests/ui/) and deploy-docs.yml
docs/            This documentation site (VitePress), deployed to Cloudflare Pages:
                 guide, design, roadmap, decisions, history, runbooks, reference, research;
                 plans/ and history/reviews/ are kept in git but not published
CLAUDE.md        Rules for AI coding agents working in this repository
.claude/agents/  Sub-agent definitions: opus-builder (builds) and fable-reviewer (reviews)
docker-compose.yml
```

## Conventions

- **New capabilities get their own top-level folder,** e.g. `integrations/<lakehouse>/` for data-lake
  connectors or `agent/` for the AI service. Each folder has a README and, if it runs, a service in
  `docker-compose.yml`.
- **Isolation:** containers, volumes, networks and images are prefixed `cubebi-`; ports are in the `1845x` range
  on `127.0.0.1`; the network stays on `10.246.10.0/24`.
- **Secrets** live only in `.env`, which is git-ignored. Add new keys to `.env.example`, without values.
- **Docs** go in `docs/`. A push to `main` that changes `docs/` redeploys the site automatically.
- **Process:** see [How we work](/guide/workflow).
