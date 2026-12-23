# ADR 0042: Nine slots, and building ahead

**Status:** Accepted · **Date:** 2026-12-22 · **Applies from:** epic 1.1, packages 12 and 13 (task 1.1.13) · **Amends:**
[ADR 0027](/decisions/0027-parallel-builders) (three slots, the source of the guard copies, the packages that run alone, the
freeze) and [ADR 0017](/decisions/0017-orchestrator-builder-reviewer) (who accepts a failed comparison)

D-1.1-w1 to w5 are the owner's, agreed on 2026-12-22 ([change log of phase 1](/roadmap/phase-1-identity-content)). D-1.1-w6 to w10
were taken by the orchestrator that day, under the owner's standing approval of recommended answers (2026-12-04,
[operating model](/design/operating-model)), and so were w11 to w17, except that the owner agreed by name to three readings on the same
day: w14, w16, and that w3 covers every file. Package 12 builds the slots, the guards and the limits on machine load. Package 13 writes
the working rules for w2 to w5 into [How we work](/guide/workflow#parallel-packages) and lets the merge check hold what a script can.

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
| D-1.1-w11 | The final review of a package built ahead starts only on a head that holds the lower package's approved head |
| D-1.1-w12 | At most two unmerged packages below a third |
| D-1.1-w13 | A migration is in work from its branch's start to its package's approval; a chain has one in work |
| D-1.1-w14 | Documentation is merged on GitHub and only its objects are fetched here; the fingerprint guard does not change |
| D-1.1-w15 | The standing acceptance covers agents, not the orchestrator's own slips |
| D-1.1-w16 | A review counts after an accepted comparison only when every failure line lies wholly outside the reviewed slot and the live stack |
| D-1.1-w17 | The merge check fails on a new migration or realm script whose number is not above the highest on `main`; numbers are reserved in the roadmap's index by a records pull request |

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
- **What is reviewed is what is merged.** A package built ahead is reviewed once, on a head that holds the approved head below it. The merge
  check then asks (`--base`) that the first merge that brought the lower approved head into `main` holds nothing after that approval but record
  commits and clean merges of `main`, and has exactly the tree of its second parent. That one merge decides; a later one from the same head
  changes nothing. So the lower package is never squashed. A revert on `main` afterwards the check does not see: it counts as dropped.
- **The guard stays as strict as it was.** A moved `main` or `origin/main` still fails every open comparison. A documentation merge is made on
  GitHub, and a fetch brings its objects without moving a ref. The local `origin/main` is then behind, so the merge check asks the remote
  for the tip (`--remote-tip`), and it takes only documentation by a fixed table (`--docs-only`). Every new step of `main` must be what a merged
  pull request leaves: a merge that contains the `main` before it and has the tree of its second parent. Anything else is a push by hand.
  A clean local merge pushed by hand has the same form and passes, so the orchestrator also compares each new step with the merge commits
  GitHub reported for its own merges, from the last value of `main` it compared (the desktop app may have refreshed `origin/main` since), also after
  an ordinary fetch in a pause.
- **Numbers rise on `main`.** A fresh copy and CI apply 0009 before 0010 and pass. The live stack, which has 0010 already, would refuse 0009 at the
  deploy. The merge check always looks at this, so the refusal comes before the live stack is touched.
- **The standing acceptance asks for proof.** Each failure line needs the command that caused it, not a likelihood. Data, secrets, live containers,
  other projects, anything a reviewer changed and the orchestrator's own slips stay with the owner. The owner's standing approval of
  recommended answers (2026-12-04) does not widen it: a failed comparison outside the standing exceptions waits for the owner.
- **A second accepted cause.** The Claude desktop app refreshes `origin/main` in the main checkout when a session is opened. No agent does that, so
  the standing acceptance of D-1.1-w5 does not reach it. The owner accepted it on 2026-12-22, asked by name, for that day's case and the same kind in
  future, each case reported. The guard prints one line for any number of moves, so every reflog entry between the two captures must be the app's, each
  with its own log line whose `baseRepo` is this repository's main checkout, and together they lead from the old value to the new one. The new value
  is on GitHub's `main`, and the move is a fast-forward whose every step is a merge GitHub reported for one of the orchestrator's own pull requests:
  a refresh would otherwise hide a push straight to `main` from the merge check. A review whose slot is the main checkout is run again.

## Consequences

- Up to nine packages are built at once. Reviews, merges and live deploys still take their turn, and with nine busy slots nearly every comparison
  ends "NOT DECIDED": the orchestrator matches each item to a logged act. One line per slot with its number of items helps to read them.
- A change to a guard protects nothing until it is merged and fetched, and the orchestrator has exported new copies for every slot.
- Two packages with disjoint files can still not fit together, such as a new column and a page that lists all columns. CI and the evidence on
  the merged head, and the review of the epic, have to catch that.
- Between two pauses the local `origin/main` can be behind the remote. Whoever reads it then reads an older `main`.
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
- **Teaching the guard to accept a logged move of `main`:** it would have to judge ancestry and a log, and an agent that fetches could hide
  behind a logged event.
- **A cap by counting running rehearsals:** two that start together both count too few. A lock cannot be taken twice, and the kernel frees it when its holder ends.
