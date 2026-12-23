# ADR 0016: Independent review by the most capable model at fixed gates

**Status:** Accepted, amended by [ADR 0017](/decisions/0017-orchestrator-builder-reviewer), and by
[its amendment of 2026-12-23](/decisions/0017-orchestrator-builder-reviewer#amendment-of-2026-12-23-the-models) (reviews run on Claude Opus 5.6, no longer on Fable) · **Date:** 2026-12-02 · **Applies from:** Phase 1

## Context

After the research and planning, the owner wants routine implementation to run on Claude Opus, which is faster and
cheaper, and to keep Claude Fable for review. Phase 0 showed why review matters: a token-verification bug sat in
the code from the first commit and was found only when a new check happened to exercise it. The session that
writes code tends to re-read it with the same assumptions it wrote it with.

## Decision

- Implementation sessions may run on any model. Review at defined gates is done by a separate sub-session pinned
  to Fable, defined in `.claude/agents/fable-reviewer.md`.
- Gates: **G1** security-sensitive pull requests, **G2** end of each epic, **G3** end of each phase before
  tagging, **G4** on request. The exact rules are in [How we work](/guide/workflow#independent-review-gates).
- The reviewer is read-only and receives the diff range and task IDs, not the author's conclusions.
- Blockers must be fixed before merge. Each review is recorded in the pull request and the build log.

## Consequences

- Most tokens are spent at the cheaper rate; the expensive model is used where a mistake costs most.
- A review adds time to security-sensitive pull requests and to the end of every epic and phase.
- The reviewer shares the same documentation and may share blind spots with the author. It supplements
  `scripts/verify.sh`, tests and the independent security review in Phase 6; it does not replace them.
- If the reviewer definition cannot be loaded, the working session starts a general-purpose sub-session with the
  model set to Fable and the same instructions.

## Alternatives considered

- **Everything on Fable:** highest quality per step, roughly twice the token price, and no independent second
  look.
- **Everything on Opus with no review:** cheapest; leaves the gap that Phase 0 exposed.
- **Review only at the end of a phase:** fewer reviews, but security mistakes would sit unmerged-in-name-only for
  weeks and be costlier to unpick.
- **The built-in `/code-review` command alone:** useful and still available to the owner at any time, but it runs
  when someone remembers to type it. Gates written into the workflow run by rule.
