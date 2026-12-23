# Contributing to CubeBI

Start with the [README](README.md) for an overview and [Getting started](docs/guide/getting-started.md)
for prerequisites, a first run and sign-in. The [developer guide](docs/guide/developer.md) maps the code
and explains how to add pages, routes and tests.

## Propose a change

Issues and bug reports are welcome. For a vulnerability, follow [SECURITY.md](SECURITY.md) and report
it privately. Never post vulnerability details in a public issue, pull request or discussion.

We treat outside pull requests as proposals. We don't merge outside commits or run them on the host
or live stack. GitHub runs CI on its own runners without repository secrets. If we take up a proposal,
we plan, implement and review the change here and credit the author. We can't guarantee adoption or a
response date. CubeBI's code and documentation use the [Apache License 2.0](LICENSE).

## Work on a roadmap task

1. Confirm the [roadmap task](docs/roadmap/index.md), outline the change and agree on significant scope
   changes with the owner. Use a separate worktree and a short branch name without slashes.
2. Add tests for the change. For authentication, permissions or data handling, check both allowed and
   refused requests. Keep secrets in the local `.env`. Never print or commit them.
3. Update the affected documentation and roadmap in the same pull request. Record any follow-ups.
4. Run `./scripts/check-secrets.sh` before committing. Before pushing, run
   `./scripts/check-secrets.sh --range <base>..HEAD` with the actual base commit.
5. Push the branch and open a pull request for review. Merge when relevant checks pass and branch
   protections allow it. Never push directly to `main`.

## Run local checks

From the repository root, use Node.js 22.19 or later and run the checks relevant to your change.
Each line runs independently of the others.

```sh
(cd platform && npm ci && npm test && npm run lint && npm run typecheck && npm run format:check)
node --test 'tests/cube/*.test.mjs'
node --test 'tests/web/*.test.mjs'
(cd web && npm ci && npm run build)
(cd docs && npm ci && npm run build)
```

Use an isolated copy for tests that write data. For API and browser checks, follow the
[copy instructions](docs/guide/developer.md#set-up-and-run-the-tests) and match `CUBEBI_SLOT` and
`TMPDIR` to your [test slot](docs/reference/testing.md#slots). Source builders have no test slot.

## Working rules

Read the [hard rules](CLAUDE.md#hard-rules) on isolation, secrets, `checkAuth`, Cube development mode,
Cube Core patches, data safety, the Cube documentation snapshot and image digests.
Applied database migrations and Keycloak realm scripts are append-only.

Coding agents follow [AGENTS.md](AGENTS.md) or [CLAUDE.md](CLAUDE.md) for their workflow.
If this summary differs from those instructions or the [workflow guide](docs/guide/workflow.md),
the applicable workflow instructions take precedence.
