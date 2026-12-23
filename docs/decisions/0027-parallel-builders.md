# ADR 0027: Parallel builders

> The Kimi provisions in this record were retired on 2026-12-23. See the [active workflow](/guide/workflow) for current builder and test slots.

**Status:** Accepted · **Date:** 2026-12-11 · **Applies from:** epic 1.1, package 8 (task 1.1.8) · **Amends:**
[ADR 0017](/decisions/0017-orchestrator-builder-reviewer) (its consequence "only one builder runs at a time") and
[ADR 0026](/decisions/0026-kimi-second-builder) (one Kimi run, network and sign-in volume per slot) · **Amended by:**
[ADR 0042](/decisions/0042-nine-slots-and-building-ahead) (2026-12-22: nine slots, the guard copies from `origin/main`, building ahead)

## Context

ADR 0017 let one builder run at a time: there was one working tree, one running stack and one set of ports, and most
packages edit shared files (the roadmap, the build log, `scripts/verify.sh`, the configuration reference). With Kimi
as a second builder (ADR 0026) and plans that hold several independent packages, building one package at a time
became the slowest part of the loop. The owner asked on 2026-12-11 to "add the task and plan it after package 7"
(D-1.1-p1). The plan (`docs/plans/1.1-engineering-baseline.md`, package 8) went through three gate P passes; the
owner's decisions along the way are D-1.1-p1 to D-1.1-p10.

## Decision

Up to three builders work at the same time, one per **slot** (1, 2 or 3), on packages the plan marks as independent.
The main checkout is the orchestrator's (D-1.1-p6). Merges, live deploys, G2 and G3 stay one at a time.

- **A slot** is a fixed git worktree beside the repository (`<repo>-slotN`, created once and kept, D-1.1-p8), a scratch
  folder (`<scratch>/slotN`), a throwaway copy on its own ports and subnet (`cubebi-rbN` on `18550+10N` to
  `18556+10N`, `10.246.(11+20N).0/24`), its own test names and subnets (`cubebi-kctestN-…`, third octet plus 20N), its
  own Kimi run, network and volumes (`cubebi-kimi-runN`, `cubebi-kimi-netN` on `10.246.(16+20N).0/24`,
  `cubebi-kimi-homeN`, `cubebi-kimi-guardN`, image `cubebi-kimiN:local`; D-1.1-p9), and its own fingerprint. The table is
  closed and lives in one place, `scripts/slots.sh`; a name in no row follows the rules of before.
- **Slot 0** is the main checkout with the names of before (`cubebi-rb` on `1855x`, `cubebi-kctest-…`). It is the
  orchestrator's folder: deploys, backups, roll-backs, `init-env.sh --add-missing` and the records happen there, at a
  detached checkout of the head being deployed, while no agent runs. CI runs in slot 0, and so do the evidence checks
  of trees from before this package. No builder works in slot 0 once this package has merged, and Kimi has no real
  run, build or sign-in there (D-1.1-p10): the launcher refuses those forms in slot 0, and slot 0's Kimi volume is
  removed, so the owner's refresh token is held three times at most.
- **The slot binding.** Every slot-aware script takes its slot from `CUBEBI_SLOT` and refuses a slot that is not the
  slot of the tree it lies in (the main checkout, `<repo>-slotN`, or a copy folder of that slot). While any slot
  worktree exists, `CUBEBI_SLOT` has no default, so a builder whose shell fell back to the main checkout cannot act as
  slot 0. A worktree has no `.env`, `backups/` or research snapshot; the guards read the main checkout's, and no
  builder writes the live `.env` (keys reach it through the orchestrator's `init-env.sh --add-missing` at the deploy).
- **The fingerprint (format v8)** records every worktree with its slot, each Docker object with its slot, and the
  orchestrator's **slot state log**, written only by `agent-fingerprint.sh slot-event` (agent and orchestrator starts
  and ends, per slot; a start while one is open and an end with no start are refused). A slot is **quiet** during a
  run when it was idle at the "before" capture and no event for it was logged until the "after" capture. Another slot
  that was quiet must be unchanged; one that was not quiet has its changes listed as items for the orchestrator to
  attribute against the logged events, with old and new values. Live volumes and Kimi's sign-in and guard volumes
  removed or recreated always fail; a log that was rewritten rather than appended fails. The orchestrator never runs
  the copy of the script in the watched slot's worktree, which that slot's builder may change: it exports the script
  and `scripts/slots.sh` from the slot's committed `HEAD` into its own scratch folder, outside every slot's scratch
  folder `<scratch>/slotN` (slot 0's `<scratch>/slot0` included), with a line that stops at a failed export and
  proves each copy by its blob hash, and runs those, with `--repo` naming the worktree; each capture records a hash of
  both files, so a pair taken by different code fails, and a hash of each worktree's `.git` file (G1 pass 1 of package
  8, S1 and notes). A capture, an event or a comparison counts only with its own output line (a comparison only with
  its verdict line), never by exit status alone (G1 pass 2, S5).
- **Clean merges of `main`.** When `main` moves under an approved branch, the orchestrator merges `main` into it.
  `scripts/check-clean-merge.sh` decides whether the merge is clean: only record commits and two-parent merges of
  commits of `main` after the approval, each merge's tree exactly the one git computes (attributes from `main`'s side),
  no path but the record paths changed on both sides, the newest merge of the current `origin/main` tip, and the
  head containing that tip. A clean merge needs CI and the evidence on the merged head, not a new review (D-1.1-p4);
  any other merge is resolved by a builder and reviewed. The record files merge as a union.
- **Packages that run alone** (with no agent in any other slot): those that add a migration or a realm script, those
  that change `docker-compose.yml`, a guard script, `.github/workflows/`, `kimi/`, the agent definitions, `AGENTS.md`,
  `CLAUDE.md` (other than its check counts), the workflow page or the operating model, and every package the plan does
  not mark independent. A package is independent only when its files are disjoint from the others' apart from the
  record paths.

**What this loosens**, each item agreed by the owner (D-1.1-p2, p4, p5, p7, p8, p9): more than one builder (L1); a
builder writes in its slot's worktree beside the repository, not inside the repository (L2); another slot's branch
refs that moved while that slot was not quiet are listed, not failures (L3); the freeze on pushes and fetches covers
only fetches, merges into `main`, tags, deploys and the branches of slots with an agent running (L4); a review may
run beside a builder in another slot (L5); a Kimi run per slot, on three bridges with outbound internet (L6); hard rule
1 names the slot ranges, the Kimi networks and the Kimi self-test's two kernel-picked loopback ports (L7); a clean merge
of `main` is covered by the approval (L8); another slot's throwaway volumes (L9), branches, remote-tracking refs and
worktrees (L10) that changed while that slot was not quiet are listed, not failures.

**What it adds as restrictions:** the slot binding without a default; no builder writes the live `.env`; the packages
that run alone; the new fingerprint failures (a quiet slot that changed, a worktree, branch or ref of a quiet slot or
of no slot added or removed, a rewritten slot log); every merge the clean-merge check accepts merges a commit of
`main`, and the head contains `origin/main`'s tip for both limbs of merge condition 1; one Kimi bridge per slot, a
probe at the start and the end of every run, and no Kimi run, build or sign-in in slot 0.

## Consequences

- Up to three packages are built, evidenced and reviewed at once. Shared files (`scripts/verify.sh`, the
  configuration reference, the check counts of `CLAUDE.md`) still serialise the packages that touch them, by the
  disjoint-files rule: what remains of ADR 0017's reason for one builder.
- Merges wait for a moment when no agent runs; with three slots that can take a while. A package branch needs a clean
  merge of `main` after every records pull request merged under it.
- Two disjoint packages can reach `main` without a reviewer reading their combination (L8). CI, the evidence check and
  `verify.sh` on the merged head, the disjoint-files rule, and G2 and G3 (which read the whole epic and phase) guard it.
- A builder could append to the slot state log, which lies in the orchestrator's scratch folder outside every slot's
  scratch folder, so the builder limits forbid it. The comparison prints the window's events, the orchestrator checks
  that it wrote each, and a rewritten log fails.
- Three copies of one Kimi refresh token: a refresh in one slot may sign the others out, seen as a failed run.
- A tree from before this package cannot run in slots 1 to 3 (its scripts know only `1855x`); its rehearsal and
  `--upgrade-from` run in slot 0. A clone without slot worktrees cannot run Kimi.

## Alternatives considered

- **One builder at a time** (ADR 0017): simplest, and the slowest part of the loop once plans hold several
  independent packages.
- **Several builders in one working tree:** they would overwrite each other's files and copies, and no fingerprint
  could tell one builder's change from another's. Rejected.
- **Worktrees with slots, the main checkout as slot 0 for a builder:** rejected by the owner (D-1.1-p6, offered
  against "Main = orchestrator's"): deploys, backups and roll-backs need a folder no builder works in.
- **Worktrees with slots, the main checkout as the orchestrator's:** chosen.

The names, ports, subnets and commands are in the [configuration reference](/reference/configuration#slots); the
procedure is in [How we work](/guide/workflow#parallel-packages).
