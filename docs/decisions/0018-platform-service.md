# ADR 0018: A separate platform service

**Status:** Accepted · **Date:** 2026-12-03 · **Applies from:** Phase 1 · **Amends:**
[ADR 0005](/decisions/0005-web-stack)

## Context

Today one Node process, `web/server/index.js` in the `cubebi-web` container, does three jobs: it serves the API
for charts, dashboards and the query log, it proxies the allowed Cube endpoints with a token it signs itself
([ADR 0004](/decisions/0004-server-side-cube-proxy)), and it serves the built React client. It is about 350 lines
of plain JavaScript and the only one of our own processes that holds the Cube signing secret and the `bi_app`
credentials.

Phase 1 adds identity, sessions, permissions and content (folders, sharing, audit) to that server side. The
[platform design](/design/platform) already has a control-plane service, `cubebi-platform`, behind a reverse
proxy, `cubebi-proxy`, with the UI drawn as its own box. The roadmap asked whether to split the server out now or
grow it in place (decision O1). The owner chose the split on 2026-12-03, the roadmap's default.

## Decision

- **`platform/`** holds the control-plane API, written in TypeScript ([ADR 0019](/decisions/0019-typescript-for-new-code)).
  It runs as `cubebi-platform`. Of today's server code, everything that holds a secret or talks to Cube or the
  platform database lives here: the API, the Cube proxy with its endpoint allow-list, the host guard and the internal query-log endpoint
  that Cube's logger posts to.
- **`web/`** holds only the React client: its source, its build and its development server. It has no server
  code.
- **A reverse proxy, `cubebi-proxy`**, gives client and API one origin. It serves the client's built files itself
  and forwards `/api` and `/cubejs-api` to the platform. It publishes the app's address, `127.0.0.1:18450`; the
  platform publishes no port.
- The `cubebi-web` container, today's and the one on the design page, is replaced by `cubebi-platform` plus
  `cubebi-proxy`.
- The order is the plan's (`docs/plans/1.1-engineering-baseline.md`): first the platform service (task 1.1.4),
  which for a short time still serves the client and keeps today's published address; then the proxy (task
  1.1.5), which takes over that address and the client's files. The proxy's software and settings are recorded in
  their own decision record when it is built.

## Consequences

- A clear boundary: the code that holds secrets and talks to Cube is in one service with its own image, tests and
  review, and the client is static files with no access to either.
- The client can be built once and served without Node at runtime; the proxy serves the files.
- The client still never talks to Cube directly: the proxy forwards Cube requests to the platform, which keeps
  the allow-list and signs the token. ADR 0004 stays in force.
- One more container and image to pin, build, verify and upgrade, and one more hop on every request.
- A rename that every script and page must follow: `docker-compose.yml`, `scripts/verify.sh`, the reference and
  guide pages and `README.md` name the `cubebi-web` container today, the runbooks name the `web` service and
  `CLAUDE.md` the `web/` folder, and Cube's logger posts to it by its service name. An
  existing install needs `--remove-orphans` once, because the old container holds the published port.
- Until the proxy exists, the platform service also serves the client, so the split is only complete when task
  1.1.5 is done.

## Alternatives considered

- **Grow `web/server` in place:** no rename and no new container now. But identity, sessions, permissions and
  content would accumulate in a single file next to the client's build, the design's control plane would have to
  be carved out later under more code, and the client could not be served without the Node process that holds the
  secrets.
- **A framework that serves API and client together (for example Next.js):** one tool for routing, rendering and
  the API. But the client is a small single-page app with hash routes that needs no server rendering, the
  framework would tie the control plane's release cycle and runtime to the UI's, and [ADR 0005](/decisions/0005-web-stack)
  already judged a full framework more than this tool needs. It would also keep the client and the secrets in one
  process, which is what this decision is meant to end.
