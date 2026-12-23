# ADR 0042: Nine slots, and building ahead

**Status:** Accepted · **Date:** 2026-12-22 · **Applies from:** epic 1.1, packages 12 and 13 (task 1.1.13) · **Amends:**
[ADR 0027](/decisions/0027-parallel-builders) (three slots, the source of the guard copies)

D-1.1-w1 to w5 are the owner's, agreed on 2026-12-22 ([change log of phase 1](/roadmap/phase-1-identity-content)). D-1.1-w6 to w10
were taken by the orchestrator that day, under the owner's standing approval of recommended answers (2026-12-04,
[operating model](/design/operating-model)). Package 12 builds the slots, the guards and the limits on machine load. The working rules
for w2 to w5 (what may be built ahead, what runs side by side, how documentation is merged, when a failed comparison is accepted)
are written into [How we work](/guide/workflow) by package 13.

## Context

Three builders (ADR 0027) were busy, and finished packages waited: for a review, for a merge, for a moment in which no agent ran. The
owner asked for more to be done early. Nine slots need more than larger numbers:

- Several scripts counted to three by themselves. One of them made the fingerprint guard weaker without a word: with only its patterns
  widened, a change in quiet slot 7 was an item to look at, not a failure.
- The guard scripts were exported from the watched slot's own branch. A branch from before this change can read neither an event of slot 4
  nor its worktree, so open comparisons would fail.
- Nine rehearsals at once would fill a disk that other projects share, through Docker's build cache, which no rule lets us prune.

## Decision

| ID | Decision |
|---|---|
| D-1.1-w1 | Nine build slots, 1 to 9. Slot 0 stays the main checkout, the orchestrator's |
| D-1.1-w2 | Building ahead: the next package may start on a finished one before that one is merged, and is updated and proven again when a review changes it |
| D-1.1-w3 | Disjoint files decide whether packages run side by side, also when one changes the database, CI or the guard scripts, with one database change in work per chain |
| D-1.1-w4 | Documentation pull requests are merged while agents work; live deploys wait for a pause |
| D-1.1-w5 | A standing acceptance of a failed comparison when the orchestrator can prove that one of its own agents caused it and that nothing was harmed; each one is reported |
| D-1.1-w6 | Slots 4 to 9 continue the formula: ports `18550+10N`, third subnet number + 20N. Slots 0 to 3 keep every number |
| D-1.1-w7 | A slot is one digit, for good. A tenth slot is a new plan |
| D-1.1-w8 | The orchestrator's guard copies come from `origin/main`, never from the slot's branch |
| D-1.1-w9 | At most six rehearsals run at once, and none starts with under 200 GB free (20 GB in slot 0) |
| D-1.1-w10 | No new name family for containers started by hand: they are `cubebi-selftestN-<check>`, and a name in no row goes on failing |

- **One place counts.** `scripts/slots.sh` holds the list of slots and its patterns, with the digits written out: in a language locale bash takes
  `²` for a digit in `[0-9]`. The other scripts read them from there. `tests/api/lib.mjs` cannot source shell and has its own list, which the
  self-test compares. The self-test also builds the whole table, 110 ports and 71 subnets, and fails when two meet. It looks in the scripts for the
  forms that counted to three before, and for a subnet pattern without its closing dot, and fails on one. A count written in another way, such as
  a list of all ten, it does not find: that is for the review.
- **An unknown slot fails.** A slot number that is not one listed digit gives no name, port or subnet; an empty one was slot 0 before. A slot
  that the comparison finds in neither the quiet nor the busy list counts as quiet, so its changes fail.
- **Kimi stays in slots 1 to 3** (D-1.1-p10). Slots 4 to 9 have no Kimi names, and the launcher refuses its forms there.
- **The guards are approved code.** All slots use one version, so all can read the shared slot log. A package that changes a guard is watched by
  the approved version and proves the new one by its self-test. The exception is the Kimi launcher, which takes its own copies from its slot's `HEAD`.
- **Tickets.** Before a rehearsal makes a copy, it locks one of the numbered files in `<scratch>/tickets` (six at first) and holds it until it ends. The number of
  files is the cap. Without the folder slots 1 to 9 refuse; only slot 0, for CI and a clone without slots, goes on without a cap. The lock is held by a small process of its
  own that ends with the script. A lock the script held itself would pass to every program it starts, and one left running would keep the ticket.

## Consequences

- Up to nine packages are built at once. Reviews, merges and live deploys still take their turn, and with nine busy slots nearly every comparison
  ends "NOT DECIDED": the orchestrator matches each item to a logged act. One line per slot with its number of items helps to read them.
- A change to a guard protects nothing until it is merged and fetched, and the orchestrator has exported new copies for every slot.
- After a restart of the host the scratch folder may be empty. Then every rehearsal in slots 1 to 9 is refused until the tickets are made again: a
  cap that goes without a word is no cap.
- A tree from before this change runs in slots 0 to 3 only, also as the start of `--upgrade-from`, and its rehearsal takes no ticket.
- The limit on free disk also stops a rehearsal when another project filled the disk. No option lowers it.
- Slot 5's subnet `.111` begins like slot 0's `.11` (likewise 6 and 8). Every pattern in the scripts has the closing dot, and the self-test keeps it so.

## Alternatives considered

- **More than nine slots, or two-digit numbers:** `cubebi-rb1` would be the start of `cubebi-rb10`, and every pattern would need a guard against it.
- **Other port and subnet blocks for the new slots:** a second rule to misread. The present formula stays inside the byte range and meets nothing.
- **Guard copies from the slot's branch, as before:** old branches fail on new slots, and a branch could bring its own guard.
- **A new family for hand-started containers:** the guard would then list what it fails on now. That loosens it, and the owner has not agreed to that.
- **A cap by counting running rehearsals:** two that start together both count too few. A lock cannot be taken twice, and the kernel frees it when its holder ends.
