# CubeBI: instructions for AI coding agents

CubeBI is a self-hosted BI platform built on unmodified open-source Cube Core. It rebuilds Cube Cloud's product
layer (dashboards, AI agent, scheduling, administration) as our own services. Docs site: https://cubebi.pages.dev
(source in `docs/`).

## Read first

- `docs/roadmap/index.md`: what to build next, task IDs, open decisions.
- `docs/guide/workflow.md`: the working rules. Follow them.
- `docs/design/platform.md` and `docs/decisions/`: why things are the way they are.
- `docs/history/build-log.md`: how it was built and what went wrong before.

## Commands

```sh
docker compose up -d --build --wait      # start or update the stack
./scripts/verify.sh                      # 38 checks of the running stack; run after every change
./scripts/rehearse-rebuild.sh            # rebuild a renamed copy from committed files, verify, remove
./scripts/seed-demo.sh                   # demo dashboard (skips if one exists)
./scripts/init-env.sh                    # create .env (never overwrites)
cd web  && npm run dev                   # UI dev server on :18453
cd docs && npm run dev                   # docs dev server on :18455
```

Build docs locally the way CI does (needs git for timestamps):

```sh
docker run --rm -v "$PWD":/repo -w /repo/docs node:22-alpine sh -c \
  "apk add -q git; git config --global --add safe.directory /repo; npm ci; npx vitepress build"
```

## Layout

`cube/` Cube config and model · `db/init/` first-start SQL · `web/` Express server and React client ·
`scripts/` operations · `docs/` documentation site · `docker-compose.yml` the whole stack.
New areas get a new top-level folder (`platform/`, `agent/`, `worker/`, `integrations/<name>/`).

## Hard rules

1. **Isolation.** The host is shared with unrelated projects. Everything is named `cubebi-…`, on network
   `cubebi-net` (`10.246.10.0/24`), with ports on `127.0.0.1` from the `1845x` range. Never touch other
   projects' containers, networks, volumes or databases. Check a port is free before taking it.
2. **Secrets.** Only in `.env` (git-ignored). Never print secret values; pass them through files or stdin. New
   keys go into `.env.example` and `scripts/init-env.sh` together.
3. **Do not define `checkAuth` in `cube/cube.js`** unless it fully verifies the token. A custom hook replaces
   Cube's JWT verification. This caused a real exposure once (ADR 0004).
4. **Never use `CUBEJS_DEV_MODE=true`.** It disables authentication.
5. **Cube Core is not patched.** Customise only through the model, `cube.js` hooks and environment variables.
6. **Data safety.** `docker compose down -v` deletes data. Use a throwaway container or the rehearsal script
   for experiments that need a clean database.
7. **Cube's docs snapshot** (`docs/cloud-vs-core/source/`) is git-ignored and must never be committed or
   published.
8. **Images are pinned by digest.** Change tag and digest together and update `docs/reference/versions.md`.

## Every change

- Prove it: `./scripts/verify.sh`, plus a new check for new behaviour. Test the refusal case, not only success.
- For UI changes, look at the running app (headless Chrome screenshots, light and dark).
- In the same pull request: tick the roadmap task, add a build-log entry (including problems and fixes), add an
  ADR for real choices, and update affected docs (`docs/reference/configuration.md` for any setting, port,
  endpoint or table).
- **Review gates** (`docs/guide/workflow.md`): before merging a security-sensitive change (G1), at the end of an
  epic (G2) and before tagging a phase (G3), start the `fable-reviewer` agent with the gate, the diff range and
  the task IDs, but not your own summary. Fix every blocker, answer every "should fix", and record the review in
  the pull request. If that agent type is not available, start a general-purpose agent with `model: fable` and
  tell it to follow `.claude/agents/fable-reviewer.md`.
- Start Claude Code from this repository's folder, so this file and `.claude/agents/` are loaded.
- Branch names have no slashes (they become docs preview subdomains). Push over SSH.
- Do not merge pull requests or tag phases unless asked.

## Things that are easy to get wrong

- Docs pages outside `docs/cloud-vs-core/` are compiled by Vue: avoid double curly braces and raw
  angle-bracket placeholders in prose (inline code is fine).
- On a fresh install, queries fail until the refresh worker has built the first pre-aggregations (about 15
  seconds on the sample data).
- Cube reads `last 2 years` as the previous two calendar years; use `last 24 months` for a rolling window.
- `/v1/convert-query` needs both `"input": "sql"` and `"output": "rest"`.
- A member in a cube cannot reference another cube's table directly; join it into the cube's base SQL.
- Views are the public surface; cubes are `public: false`.
- Cube does not reload model files by itself (no dev mode, no fast reload): after any change to `cube/model/` or
  `cube/cube.js`, run `docker compose restart cube cube-refresh`.
