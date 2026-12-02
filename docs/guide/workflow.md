# How we work

The rules that keep this project rebuildable and understandable later. They apply to people and to AI coding
agents alike. `CLAUDE.md` at the repository root is the short version for agents.

## Where things are written down

| Question | Where the answer lives |
|---|---|
| What are we building, and in what order? | [Roadmap](/roadmap/) |
| Why was it built this way? | [Decision records](/decisions/) |
| How was it actually built, and what went wrong? | [Build log](/history/build-log) |
| How do I rebuild, back up or restore it? | [Runbooks](/runbooks/rebuild) |
| What exact versions and settings does it use? | [Reference](/reference/versions) |
| How does it fit together? | [Architecture](/guide/architecture), [Platform design](/design/platform) |

If a change makes one of these pages wrong, the same pull request fixes the page.

## The loop for every task

1. **Pick a task** from the roadmap. If the work is not on the roadmap, add it first.
2. **Branch** from `main`: a short name without slashes, for example `p1-keycloak-realm`.
3. **Build it.** Follow the isolation and secret rules below.
4. **Prove it.**
   - Run `./scripts/verify.sh`.
   - Add a check to it for any new behaviour that must keep working. Include the failure case as well as the
     success case.
   - For UI changes, look at the running app (screenshots in light and dark).
5. **Write it down**, in the same branch:
   - Tick the task on its roadmap page.
   - Add a build-log entry: what was done, problems and fixes, how it was verified.
   - Add an ADR if a real choice was made.
   - Update the guide, reference and runbook pages the change affects.
6. **Open a pull request.** Describe what changed, how it was verified, and known gaps. Changes under `docs/` get
   a preview site per branch.
7. **Merge**, then confirm the docs deploy succeeded.

## Definition of done

A task is done when all of these are true:

- It does what the roadmap task says, and the phase's exit criteria still hold.
- `./scripts/verify.sh` passes, with new checks where behaviour was added.
- No secret, generated file or third-party documentation is in the commit.
- The roadmap, build log and affected docs are updated in the same pull request.
- A fresh rebuild still works. Run `./scripts/rehearse-rebuild.sh` when the change touches Compose, images, the
  seed, or the scripts.

## Finishing a phase

1. Every task is ticked or explicitly dropped with a reason.
2. Every exit criterion is demonstrated, with the evidence named on the phase page.
3. `./scripts/rehearse-rebuild.sh` passes on `main`.
4. Tag `main`: `git tag -a phase-N -m "Phase N complete" && git push origin phase-N`.
5. Update the status table in the roadmap and add a closing build-log entry with lessons learned.

## Isolation rules

The host is shared ([ADR 0002](/decisions/0002-isolation-on-shared-host)).

- Everything this project creates in Docker is named `cubebi-…` and lives on `cubebi-net`.
- Ports are published on `127.0.0.1` only, from the `1845x` range. Check a port is free before using it, and add
  it to the [configuration reference](/reference/configuration).
- Never read from, restart or reconfigure another project's containers, networks or volumes.
- New services are added to `docker-compose.yml` with a pinned image digest.

## Secrets

- Secrets live only in `.env`, which is git-ignored. New keys are added to `.env.example` (without values) and to
  `scripts/init-env.sh`, which checks the two stay in step.
- Never print a secret to a terminal, log or pull request. Pass values through files or stdin.
- CI gets the narrowest token that works ([ADR 0008](/decisions/0008-docs-site-and-deploys)).
- Before committing, check the staged files for `.env`, build output and secret values.

## Destructive actions

- `docker compose down -v` deletes data. Take a [backup](/runbooks/backup-restore) first, and never run it on
  someone's working stack without asking.
- Experiments that need a clean database use a throwaway container or the rehearsal script, not the live volumes.

## Third-party material

Cube's documentation snapshot stays in `docs/cloud-vs-core/source/`, git-ignored and unpublished. We reimplement
behaviour and wire formats, never Cube's text, code or branding
([ADR 0015](/decisions/0015-research-method-and-cube-docs)).

## Commit and pull request style

- One logical change per commit. The message says what and why, and how it was verified when that is not obvious.
- Security fixes get their own commit with a plain description of the exposure.
- Do not rewrite history on `main`.
