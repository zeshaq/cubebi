# ADR 0017: Orchestrator, Opus builders and a Fable reviewer

**Status:** Accepted, amended by [ADR 0026](/decisions/0026-kimi-second-builder) (2026-12-11: Kimi through
`scripts/run-kimi.sh` as a second builder for light- and standard-tier packages; rule change 4), by
[ADR 0027](/decisions/0027-parallel-builders) (2026-12-11: up to three builders, one per slot) and by
[ADR 0042](/decisions/0042-nine-slots-and-building-ahead) (2026-12-22: documentation merges while agents work, and two
standing exceptions to "only the owner accepts"); its models changed on 2026-12-23 ([amendment](#amendment-of-2026-12-23-the-models))
· **Date:** 2026-12-02
· **Applies from:** Phase 1 · **Amends:** [ADR 0016](/decisions/0016-independent-review-gates)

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
plan review (gate P) twice before it was adopted. Revision 4 added the owner's standing instruction on merging;
revision 5 tightened how merging without the owner works and the guards, after the combined review of
2026-12-02. Revisions 6 and 7 added, after use: no push, fetch or merge while a sub-agent runs; only the owner
accepts an explanation for a failed fingerprint comparison; and the fingerprint records who is attached to this
project's networks.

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
   stop, and nothing writes to the working tree or the stack while a review runs. The orchestrator does not push,
   fetch or merge while any sub-agent is running, because that changes the remote refs the fingerprint records.
7. **The "working session" is split into orchestrator and builder.** The orchestrator edits only planning files
   and records; everything else, including a one-line fix, goes to a builder. Review findings go to a builder
   verbatim as a fix round, at most two rounds per gate before the owner decides.
8. **The steps of the old loop are kept and assigned:** picking from the roadmap and creating the branch go to
   the orchestrator; ticking the task on its phase page, writing the build-log entry, writing the ADR and
   updating the docs go to the builder, in the package; updating the roadmap's status tables, recording the
   review outcome and confirming the docs deploy after merge go to the orchestrator.
9. **A scoped reviewer pass follows every fix round** that changes code, configuration, scripts or documentation
   content, at every tier and whether or not the first pass had blockers. It is scoped to the earlier report and
   the fix commits, and may object to a "should fix" that was declined. A confirming pass used to be required only
   for G1 and G3. A review whose fingerprint comparison failed is discarded and run again.

   In the evidence check, a failed check of the work goes back to a builder as a fix round. A failed fingerprint
   comparison, or a secret found in something already pushed, is not a fix round: the orchestrator stops and tells
   the owner first. **Only the owner accepts an explanation for a failed comparison**, including one the
   orchestrator attributes to itself, and the outcome is recorded in the pull request.
10. **The orchestrator merges and tags under a standing instruction from the owner** (2026-12-02). The owner used
    to merge every pull request and say when to tag a phase. Now the orchestrator commits, pushes, opens pull
    requests, merges them and tags phases without asking each time, always through a pull request and never by a
    push straight to `main`. It merges only when all five conditions hold:
    1. the approval covers what is merged: the pull request's head is the head of a commit range a reviewer
       approved, and commits after it touch planning and record files only, checked with
       `git diff --name-only <approved head>..HEAD`;
    2. `./scripts/verify.sh` passes on containers that match that head, and the rehearsal where it is required;
    3. the secret check is clean over the whole range being pushed, and it loaded the secret values;
    4. every fingerprint comparison for the package held;
    5. CI is green.

    It stops and asks the owner when blockers remain after two fix rounds; when it believes a blocker is wrong, or
    wants to decline a "should fix" at the security tier, at G3 or about data access; when an open roadmap
    decision is needed or the work is not on the roadmap (a task is added only on the owner's word); when a
    command or a change about to be merged would remove or overwrite data in the live volumes, in `backups/` or in
    history on the remote; when a sub-agent broke a limit or a secret reached a pushed commit, a pull request or
    the docs site; when another project's container or volume disappeared and cannot be attributed; and when a
    change would remove or weaken the instruction, its conditions, the hard rules, the builder or reviewer limits,
    or what the guard scripts fail on. A change that only adds a restriction to these rules or guards goes through
    the security tier and is reported to the owner afterwards. A pull request that targets another unmerged branch
    is merged only after its base is in `main` and it has been retargeted to `main`. Builders and the reviewer
    still never commit, push, merge or tag.
11. **Two conditions are instructions, not technical locks, until the owner turns on branch protection.** "Never
    push straight to `main`" and "CI is green" rest on the orchestrator today, and CI is the docs deploy only until
    task 1.1.3. Branch protection for `main` and the `phase-*` tags would make them technical; that is a setting
    for the owner.

The orchestrator checks rather than trusts. It takes a fingerprint of the repository and the stack before and
after every sub-agent (`scripts/agent-fingerprint.sh`, written to the session's scratch folder), runs the secret
check (`scripts/check-secrets.sh`) right before every commit, over everything the commit could contain, and with
`--range` before every push, over the commits and their messages, and accepts a report only if it names the right
model; the gate log records the agent type and model it started. The fingerprint fails a sub-agent for changes to
this project that its role does not allow, including the `.git/` configuration and hooks; for both roles a
container of another project attached to a `cubebi-…` network (the capture records each network's members); and
for a builder a removed or recreated `cubebi-…` volume or a file removed or changed under `backups/`. Changes to
other projects' containers, volumes and networks, which those projects make on their own, are a warning that lists
the names, for the orchestrator to attribute. The secret check fails when it could not load any secret value, or
when `--range` selects no commits, so a pass always means something was compared. Plans live in `docs/plans/`;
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
  **Replaced by [ADR 0027](/decisions/0027-parallel-builders) (2026-12-11):** up to three builders, one per slot
  ([Parallel packages](/guide/workflow#parallel-packages)); packages that run alone have no other agent beside them.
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
  same files (roadmap, build log, `verify.sh`). Possible later, with its own plan (done since in
  [ADR 0027](/decisions/0027-parallel-builders), with one worktree, copy and fingerprint per slot).
- **Builders commit their own work:** fewer hand-offs, but then the record of what was reviewed depends on the
  party being reviewed, and the fingerprint could no longer insist that refs stay unchanged.

## Amendment of 2026-12-23: the models

The owner on 2026-12-23: "I dont want to use fable anymore, replace fable with opus5.6 xhigh and for regular works opus 5.6 low".

- **Reviews and every gate run on Claude Opus 5.6 at effort `xhigh`, building on Claude Opus 5.6 at effort `low`.** That this
  holds at every tier, security included, is a reading of "regular works". The two definitions name the full model, because
  the alias `opus` follows the version of the main session.
- **The reviewer stays what it was otherwise:** a separate sub-agent, read-only, with the same tools, gates and tiers. The name
  `fable-reviewer` stays, because records and briefs use it; it is historical.
- **The model check** asks for "Opus 5.6" with the version instead of "Fable". A report cannot prove its effort, so the gate
  log states it from the launch's own record ([Guards](/guide/workflow#guards)).
- **One exception is gone:** no launch gets `ANTHROPIC_API_KEY` any more, since reviews run on the owner's subscription.

What it costs:

1. **The model no longer separates the reviewer from the builder.** Plan author, builder and reviewer run on one model and
   can share its mistakes. A review is independent by its fresh context, its read-only role and a brief without the
   orchestrator's conclusions. ADR 0016 and this record set "everything on Fable" aside because it gave "no independent
   second look"; this is the answer to that, and it is a weaker separation than two models.
2. **Building at a lower effort puts more weight on the checks after it:** the evidence check, and the limit of two fix
   rounds, after which the owner decides.

Filed reports, gate logs and the build log keep the model that ran.
