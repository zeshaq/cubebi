# CubeBI development instructions

The owner retired Kimi and Muse for CubeBI. Use Codex for all builder work, including documentation. Ignore earlier instructions to use retired models. Never fall back to them. Keep the Claude fallback available.

CubeBI is a self-hosted BI platform built around Cube Core. The owner approved a lightweight Codex workflow on 2026-12-23 to speed up product development. Use it until the DataMesh production readiness checkpoint (roadmap task 5.10.6).

## Work loop

**Autonomous batch starts.** The owner authorizes Codex to select and start consecutive development batches for standalone CubeBI with local PostgreSQL. Skip DataMesh work. Respect later instructions to pause, stop, plan only or narrow the scope. Keep production deployment, release publication and changes to live data under separate owner control.

1. Check the pool, worktrees, open PRs and CI for work already in progress. Resume unfinished work first and avoid duplicate coordinators. Select the highest-priority unblocked work from `docs/roadmap/` within the approved scope. Clarify significant scope changes with the owner.
2. Implement it in its branch and worktree. Codex may plan, build, test, review and manage git in the same session. Keep related edits and tests in one PR. Handle small follow-ups directly. Delegate independent work when it helps, giving each builder its own slot and concise brief. Review agents are optional and read-only.
3. Run the tests relevant to the change. For changes to authentication, authorisation or data handling, exercise the relevant refusal cases as well as success. Fix regressions found by tests or CI. Use an isolated copy for testing that writes data.
4. Run `scripts/check-secrets.sh` before committing and its range check before pushing. Commit, push, open a PR and merge when the relevant checks pass, following GitHub's branch protections. Use existing full CI when it is applicable; let it run in the background while building independent tasks within the selected batch.
5. Update the roadmap and affected docs, and record the implemented change and known follow-ups briefly. Verify the merge, report the result and start the next eligible batch without waiting for another prompt.

When a builder batch finishes, continue directly through draft review, integration, testing, PR, checks and merge. After an interruption, check the current state before resuming. Report concrete blockers and continue independent work. Stop when the owner asks, the approved goal is complete or no eligible work remains. Identify any decision or access needed to continue.

Formal P/G1–G4 review gates, mandatory independent reviewers, full per-package fingerprints, mandatory full rebuild rehearsals, model-launch attestations and lengthy plan/review records are deferred. Run larger checks when a change needs them or a regression warrants them. The full process remains documented in `CLAUDE.md` and `docs/guide/workflow.md` for production readiness and use with Claude. The existing Claude agent files remain available. The Codex workflow above takes precedence over older process requirements during development.

## Working safely

- Reserve advisory review for significant changes, especially identity, access control, migrations and cross-package changes. Review only the affected range. Use the local Claude CLI with Claude Opus 5.6 at high effort for pool reviewers via `scripts/builder-pool.py advise BASE HEAD`. Codex handles final integration. Keep the legacy Claude agent configuration separate.
- Use GPT-6.3 Astra high for planning and architecture. From main run `scripts/builder-pool.py build N BRIEF --task X.Y.Z`. Choose GPT-6.2 Sol low (default) for routine work, GPT-6.3 Astra with `--effort medium` for complex work and `--effort high` for identity, data access and security. Use `--context FILE:START-END` for relevant lines or `--context FILE` for a whole source. Run up to six builders normally. Use `--burst` only for justified independent work. Source worktrees `cubebi-builder01` through `cubebi-builder32` have no Docker resources or `CUBEBI_SLOT`. Give each a separate brief. Review changes and commit them before sending a pinned ref to a test worker. The [pool instructions](docs/guide/workflow.md#source-builders-and-test-workers) cover handoff and reuse.
- Use scripts for repeatable checks. Monitor CI with `gh pr checks NUMBER --watch --interval 60` and inspect failing steps as needed. Record completed IDs with `scripts/builder-pool.py merged X.Y.Z` after merge and check `scripts/builder-pool.py usage` for builder tokens.
- Reserve test workers 1, 2, 4 and 9 for the scheduler while their `test-worker/N` branches are checked out. Do not start manual tests in a reserved worktree. Other workflows keep their original bindings.
- For slot-aware scripts use the existing numbered test worktrees and copy resources. Set `CUBEBI_SLOT` for the checkout (`0` for main, `N` for `cubebi-slotN`) and use that slot's scratch directory as `TMPDIR` for slot-aware scripts. Keep unrelated projects, slots, containers and volumes untouched. Preserve uncommitted work and avoid destructive git or Docker commands. Never delete the live data volumes.
- Keep secrets in the existing local `.env`; never commit them or expose them in output. The owner's explicit requests to save local credentials use a private file. Do not copy secrets to agent briefs or remote records.
- Retain per-user authentication, access policies, masking, content permissions and audit behavior. Do not loosen product security to accelerate a feature. Use `docs/guide/security.md` and the architectural decisions when changing these areas.
- Keep migration and Keycloak realm scripts append-only once applied. Use the existing versioned migration and realm mechanisms, pinned images and loopback-only development stack. Follow the runbooks for backups, restores and deployment. Production deployment remains subject to DataMesh's acceptance and the pre-production hardening checkpoint.
- Do not push directly to `main`. A worktree belongs to the assigned package; a delegated builder leaves commits and integration to the coordinating session. Do not merge unrelated or unfinished changes.

## Commands and sources

- `docs/roadmap/index.md` and the phase pages are the source of task progress.
- `docs/design/platform.md` and `docs/decisions/` explain architecture and scope.
- Use the relevant `platform` npm tests, `tests/web` and `tests/cube` Node test files, UI/API tests on a copy, and docs build. `CLAUDE.md` lists the exact existing commands and slot conventions.
- Start the local app at `http://127.0.0.1:18450`. Deployment and database maintenance remain coordinated separately from worktree edits.

## Claude compatibility

Claude Code's existing configuration stays in `.claude/agents/` and `CLAUDE.md`. The detailed original workflow can be restored by the owner.
