# ADR 0017: Orchestrator, Opus builders and a Fable reviewer

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 1 · **Amends:**
[ADR 0016](/decisions/0016-independent-review-gates)

## Context

ADR 0016 let implementation run on any model and called in a reviewer on Claude Fable at a few fixed gates: G1
only for security-sensitive pull requests, G2 at the end of every epic, G3 before tagging a phase. One "working
session" planned, built, fixed review findings and kept the records. The owner then asked for a clearer split: the
main session should act as an orchestrator, all building should be done by sub-agents on Claude Opus, and all
plans and all code should be reviewed on Claude Fable.

Two weaknesses of the old rules showed up while planning this. The reviewer could be pointed at uncommitted work,
which is not a stable thing to review and cannot be named in a record. And nothing checked what a sub-agent had
actually done: its instructions were the only control.

The full model, with its loop, limits and guards, is the [operating model](/design/operating-model). It passed
plan review (gate P) twice before it was adopted.

## Decision

Three roles: the **orchestrator** (the main session) plans, briefs, runs the gates, checks evidence, commits,
merges and tags, and keeps the records; **builders** (`.claude/agents/opus-builder.md`, Claude Opus) implement
one work package each in the working tree and never commit; the **reviewer** (`.claude/agents/fable-reviewer.md`,
Claude Fable) reviews plans and committed code and is read-only. The rules in [How we work](/guide/workflow) change as follows:

1. **G1 applies to every pull request, in tiers.** It used to apply only to security-sensitive changes. The tiers
   are light (documentation only or trivial), standard (everything else) and security (sign-in, tokens, secrets,
   ports and the other sensitive areas, plus the files that hold the rules and guards). The plan proposes the
   tier; the reviewer may raise it, never lower it.
2. **G2 applies when an epic spanned more than one pull request**, and takes the place of G1 for that epic's last
   pull request. It used to be required at the last task of every epic and skipped for documentation-only epics.
3. **G4 is unchanged:** on request, or when the orchestrator is stuck or unsure.
4. **Building is done by Opus sub-agents.** ADR 0016 allowed implementation on any model.
5. **A new gate P reviews plans** before any builder starts: once per epic, with security-sensitive or size-L
   packages reviewed as their own plan sections, and again (scoped) when an approved plan's approach, scope,
   acceptance checks or tier change.
6. **The reviewer is given a commit range, or for gate P a plan path at a commit.** Reviews of uncommitted work
   stop, and nothing writes to the working tree or the stack while a review runs.
7. **The "working session" is split into orchestrator and builder.** The orchestrator edits only planning files
   and records; everything else, including a one-line fix, goes to a builder. Review findings go to a builder
   verbatim as a fix round, at most two rounds per gate before the owner decides.
8. **The steps of the old loop are kept and assigned:** picking from the roadmap and creating the branch go to
   the orchestrator; ticking the task on its phase page, writing the build-log entry, writing the ADR and
   updating the docs go to the builder, in the package; updating the roadmap's status tables, recording the
   review outcome and confirming the docs deploy after merge go to the orchestrator.
9. **A confirming pass follows any gate whose first pass had blockers**, scoped to those blockers and the fix
   commits, as well as every security-tier G1. It used to be required only for G1 and G3.
10. **The orchestrator merges and tags under a standing instruction from the owner** (2026-12-02). The owner used
    to merge every pull request and say when to tag a phase. Now the orchestrator commits, pushes, opens pull
    requests, merges them and tags phases without asking each time, once every gate that applies has passed: the
    review is approved, `./scripts/verify.sh` passes, the rehearsal passes where it is required, the secret check
    is clean and CI is green. Work still goes through pull requests; nothing is pushed straight to `main`. The
    orchestrator stops and asks the owner when blockers remain after two fix rounds, when it disputes a finding,
    when an open decision on the roadmap is needed, when the work is not on the roadmap, or when a step would
    delete data. Builders and the reviewer still never commit, push, merge or tag.

The orchestrator checks rather than trusts. It takes a fingerprint of the repository and the stack before and
after every sub-agent (`scripts/agent-fingerprint.sh`), runs a secret check before every commit and push
(`scripts/check-secrets.sh`), and accepts a report only if it names the right model. The fingerprint fails a
sub-agent for changes to this project that its role does not allow; changes to other projects' containers and
volumes, which those projects make on their own, are a warning that lists the names, for the orchestrator to
attribute. Plans live in `docs/plans/`;
plans and filed review reports stay in git but are not published on the docs site.

## Consequences

- Every pull request is reviewed, which costs Fable tokens and time; the tiers keep documentation-only changes
  cheap.
- The owner no longer sees each pull request before it is merged. The gates, the evidence check and the stop
  conditions of the standing instruction carry that responsibility, so a gate that is skipped or passed too
  easily now reaches `main` without a human look.
- Most tokens are spent on Opus. Every hand-off loses context, so the plan and the evidence check carry the
  quality; a weak brief produces weak work.
- Only one builder runs at a time, because there is one working tree, one running stack and one set of ports.
- The agent instructions are not technical locks. The guard scripts detect a broken rule after the fact; they do
  not prevent it. The fallback for a missing agent definition loses the tool restriction and must be recorded.
- The reviewer reads the same documentation as the builder and may share its blind spots. If the owner starts the
  orchestrator on Fable, plan author and plan reviewer are the same model, separated only by context. Reviews
  still supplement `scripts/verify.sh`, tests and the independent security review in Phase 6.
- Plans and review reports are no longer published, so links to them in the docs are repository paths, not site
  links.

## Alternatives considered

- **Keep ADR 0016 as it was:** cheapest, but leaves most pull requests unreviewed, allows review of uncommitted
  work, and relies on one session to check itself.
- **Everything on Fable, no sub-agents:** highest quality per step, roughly twice the token price, and no
  independent second look.
- **Several builders in parallel:** faster in principle, but they would share one working tree, one stack and the
  same files (roadmap, build log, `verify.sh`). Possible later, with its own plan.
- **Builders commit their own work:** fewer hand-offs, but then the record of what was reviewed depends on the
  party being reviewed, and the fingerprint could no longer insist that refs stay unchanged.
