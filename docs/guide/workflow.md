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

## Independent review gates

Day-to-day work can run on a faster, cheaper model. At fixed points, a separate reviewer session on the most
capable model (Claude Fable) reads the work cold. The reviewer is defined in `.claude/agents/fable-reviewer.md`,
so it runs on Fable whatever model the main session uses
([ADR 0016](/decisions/0016-independent-review-gates)).

| Gate | When it is required | What is reviewed |
|---|---|---|
| **G1 Security-sensitive change** | Before merging any pull request that touches sign-in, sessions, tokens, permissions, `cube/cube.js`, the proxy allow-list, SQL API authentication, secrets handling, published ports or networks, the Keycloak realm, or the AI agent's tools | That pull request's diff |
| **G2 Epic complete** | When the last task of a roadmap epic is done. Skip for epics that changed only documentation | Everything the epic changed |
| **G3 Phase complete** | Before tagging `phase-N` | The whole phase diff, the exit criteria and their evidence, and whether the docs still tell the truth |
| **G4 On request** | When the owner asks, or when the working session is stuck or unsure | Whatever is named |

How a review runs:

1. The working session starts the reviewer and gives it **the diff range and the roadmap task IDs**. It does not
   give its own summary or conclusions, so the review is not anchored on them.
2. The reviewer is **read-only**. It reads the changed files in full, checks claims against the code, may run
   `./scripts/verify.sh`, and reports findings. It never edits, commits or pushes.
3. Each finding has a severity (**blocker**, **should fix**, **note**), a file and line, a concrete failure
   scenario and a suggested fix. The review ends with a verdict: **approve** or **changes required**.
4. The working session fixes every blocker, and either fixes or answers each "should fix" with a reason. It
   re-runs `./scripts/verify.sh`.
5. For G1 and G3, the reviewer is run once more to confirm the blockers are closed.
6. **Record it.** The pull request description gets a "Review" section: the gate, the number of findings by
   severity, and anything declined with the reason. The build-log entry mentions it.

A review does not replace `scripts/verify.sh`, tests or the Phase 6 security review. It is an extra pair of eyes
at the points where a mistake is most expensive.

## Definition of done

A task is done when all of these are true:

- It does what the roadmap task says, and the phase's exit criteria still hold.
- `./scripts/verify.sh` passes, with new checks where behaviour was added.
- No secret, generated file or third-party documentation is in the commit.
- The roadmap, build log and affected docs are updated in the same pull request.
- The review gates that apply (G1, G2) have run, and their blockers are closed.
- A fresh rebuild still works. Run `./scripts/rehearse-rebuild.sh` when the change touches Compose, images, the
  seed, or the scripts.

## Finishing a phase

1. Every task is ticked or explicitly dropped with a reason.
2. Every exit criterion is demonstrated, with the evidence named on the phase page.
3. `./scripts/rehearse-rebuild.sh` passes on `main`.
4. The phase review (gate G3) is approved.
5. Tag `main`: `git tag -a phase-N -m "Phase N complete" && git push origin phase-N`.
6. Update the status table in the roadmap and add a closing build-log entry with lessons learned.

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
