# ADR 0026: Kimi as a second builder

**Status:** Accepted, amended by [ADR 0027](/decisions/0027-parallel-builders) (2026-12-11: one Kimi run, image,
network and volumes per slot, in slots 1 to 3 only) and by
[the amendment of ADR 0017 of 2026-12-23](/decisions/0017-orchestrator-builder-reviewer#amendment-of-2026-12-23-the-models) (each pass this record gives to Fable is the reviewer's, on Claude Opus 5.6) · **Date:** 2026-12-11 · **Applies from:** epic 1.1, package 7 (task 1.1.7) · **Amends:**
[ADR 0017](/decisions/0017-orchestrator-builder-reviewer) (rule change 4: building is done by Opus)

## Context

Building is the largest use of Claude in this project (ADR 0017: "most tokens are spent on Opus"), and Claude's usage
limits started to stop work. The owner has a subscription to Kimi Code (the `kimi` CLI, model Kimi K3.1 Pro). Asked
on 2026-12-08 how to make the most of it, the owner agreed to this split: **Kimi builds, Fable keeps every review,
Claude orchestrates**.

Kimi Code is a third-party agent that sends what it reads and runs to Moonshot's hosted API, enforces only some of
its own permission rules in print mode, and has no notion of this project's builder limits. The plan for this
package (`docs/plans/1.1-engineering-baseline.md`, package 7) went through seven gate P passes before it was
approved; the owner's decisions along the way are D-1.1-k1 to D-1.1-k8.

## Decision

Kimi Code becomes a **second builder** for light- and standard-tier packages, and only in this form:

- **One launcher.** A Kimi build starts only through `scripts/run-kimi.sh --package <plan> <n> <brief>`. The plan's
  section at `HEAD` must name `**Builder:** Kimi` and a light or standard tier. Kimi never reviews (every gate stays
  with Fable), never orchestrates, and never pushes, opens a pull request or watches CI (D-1.1-k1, k3).
  Security-tier packages stay with `opus-builder` until Kimi has passed a **first-pass** G1 by Fable without a
  blocker on at least two standard-tier packages built through the launcher; opening the security tier is then
  again the owner's word (D-1.1-k2).
- **A container, not the host.** Kimi runs in `cubebi-kimi-run`, started from `cubebi-kimi:local` (built from
  `kimi/Dockerfile`, pinned Node image, labelled with the tree id of `kimi/` at `HEAD`), as the host user, with every
  capability dropped, `no-new-privileges`, a read-only root file system, a memory and process limit, and a time
  limit. It sees only `/work`, a clone of one commit of one branch made by the launcher, and its own home in the
  volume `cubebi-kimi-home`. It has no `.env`, no `backups/`, no host home, no SSH key or agent, no Docker socket and
  no live volume. The Kimi binary is pinned by version and SHA-256 (`kimi/kimi-version.txt`) and mounted read-only.
- **A managed policy.** `kimi/policy.toml` and `kimi/managed-config.toml`, root-owned and mode 644 in the image (the
  launcher checks owner and mode before every run, because Kimi Code skips a mis-owned policy file with only a log
  warning), disable the tools `Agent`, `AgentSwarm`, `WebSearch`, `FetchURL` and `Skill`, allow only managed
  permission rules, hooks, MCP servers and plugins, and allow only the provider `managed:kimi-code` and the model
  `kimi-code/k3.1-pro`. The agent file `kimi/builder.md` repeats the disabled tools under `disallowedTools`, and holds
  the builder limits that `.claude/agents/opus-builder.md` holds, byte for byte in a marked block, with container
  limits that win where they are stricter.
- **The work comes back as a patch.** The launcher never uses the clone's `.git`. It builds the patch with its own
  bare copy of the commit, its own index, no git configuration but its own, and attributes read from the commit, then
  rejects the whole patch if it touches a path in `kimi/protected-paths.txt` (read from `HEAD`), holds a symlink, a
  nested repository, a binary file, a file over 5 MB or more than 20 MB in all, or if a secret scan of the stream,
  standard error, the patch or the exported session finds a secret (the `.env` values and Kimi's own token fields).
  Otherwise it applies the patch unstaged and runs the builder fingerprint comparison, as for any builder.
- **Review before run** (D-1.1-k8). Nothing from a Kimi patch is executed or loaded by any tool on the host or in a
  copy until a Fable G1 pass has read the commit that holds it, for every Kimi patch of a package. The order of a
  Kimi package is in [How we work](/guide/workflow#a-kimi-package).
- **Second step by Opus.** Kimi never writes `tests/api/` or anything else on the protected floor (D-1.1-k7). The API
  tests of a Kimi package, and anything else on that floor that is not security tier, are written by `opus-builder`
  from Kimi's report, in a second step of the same package. The orchestrator writes a Kimi package's roadmap tick and
  build-log entry from Kimi's report.

## Options weighed

1. **Opus only** (ADR 0017 as it was). Simplest and best understood; it does not answer the usage limits.
2. **Kimi on the host, behind wrappers** (plan revisions 1 and 2). Rejected after two gate P passes: Kimi would run
   as the host user with the host's home, SSH agent and Docker socket, and the wrappers around the project's scripts
   stopped those scripts from working without stopping a determined command.
3. **Kimi in a container with an allow-list proxy** (only Moonshot's API, npm and the CDN Kimi downloads its tools
   from). The tightest network; it needs a proxy of our own and a list kept up to date with the CLI. Offered to the
   owner and declined (D-1.1-k6).
4. **Kimi in a container on an open bridge** (chosen, D-1.1-k6, the owner's "Open bridge, accepted"). The container
   and the launcher are the fence; the network is an ordinary bridge with outbound internet.

## Consequences

**What leaves the host** (D-1.1-k4): every file Kimi reads in the clone (the tracked files and the history of one
branch), the brief, and the output of the commands it runs, go to Moonshot's hosted API. Telemetry is turned off
(`KIMI_DISABLE_TELEMETRY=1`), and web search and fetch are disabled. A secret that reaches the stream, standard error,
the patch or the exported session stops the run (`KIMI-RUN: REJECTED; secret found`, exit 6), and it must then be
rotated: it has reached a third-party model host.

**What the container can reach** (D-1.1-k6, verbatim): the owner accepts that a Kimi run **can reach this host's
services bound to all addresses, other projects' ports published on all addresses, and the host's LAN**. The launcher
still refuses a run when, from `cubebi-kimi-net`, a probe it starts itself can reach any running live `cubebi-…`
container or the gateway's ports 18450 and 18456. The same reach applies to the copy's containers and Docker builds
that run a Kimi package's code during its rehearsal, after a Fable pass has read that code; the orchestrator puts that
reading to the owner as its own line in the pull request of this package.

**What persists in the home volume** `cubebi-kimi-home`: Kimi's sign-in (`credentials/`, `oauth/`, `device_id` and
`region`, copied from the owner's `~/.kimi-code/` by `--seed-login`), its sessions and logs, the `fd` and ripgrep
binaries it downloads from Moonshot's CDN, and its user configuration. The owner's `config.toml` is **not** copied: the
seed writes a minimal one with only the provider `managed:kimi-code` (with its `oauth` subsection), the model
`kimi-code/k3.1-pro` (with its overrides) and `[thinking]`, because the owner's file also names other models and the
search and fetch services, each with its own `api_key` and `oauth` fields, which a run could read through `Bash` and
which no scan would recognise (G1 pass 1, S1). The user configuration cannot widen the managed policy. The provider's
address, type and `oauth` subsection and the model alias entry are hashed into a second volume, `cubebi-kimi-guard`,
which the run never mounts; a run is refused when the hash no longer matches, and rejected when it changed during the
run. Kimi's own sign-in token is readable by Kimi;
the managed `Read` rule on `/home/kimi/.kimi-code/**` is only a catch for slips. The owner's own CLI and the volume
hold one refresh token; signing in again rotates it.

**The deny rules are a catch for slips, not a control.** Kimi Code matches a rule's argument with `picomatch`: `*` does
not cross `/` and does not match a leading dot, `Bash` rules match the whole command string, `Grep` and `Glob` rules
match the search expression rather than a path, and a pattern that does not parse is skipped silently. What the rules
of an earlier draft matched (gate P pass 3, `picomatch` 4.0.7):

| Rule | Input | Denied |
|---|---|---|
| `Bash(git push*)` | `git push`, `git push origin main` | yes |
| `Bash(git push*)` | `git push origin HEAD:refs/heads/x` | no |
| `Bash(git add*)` | `git add docs/a.md` | no |
| `Bash(git checkout*)` | `git checkout -- platform/src/a.ts` | no |
| `Bash(git config*)` | `git config core.fsmonitor /work/x.sh` | no |
| `Bash(git commit*)` | `git commit -m "a/b"`, `git -C /work commit …`, `cd /work && git commit …` | no |
| `Bash(curl*)` | `curl https://example.org/x` | no |
| `Read(.git/*)` (resolved under `/work`) | `/work/.git/config` | yes |
| `Read(.git/*)` | `/work/.git/hooks/pre-commit`, `/work/.git/info/attributes` | no |
| `Read(*.kimi-code*)` | `/work/.kimi-code/local.toml`, `/home/kimi/.kimi-code/credentials/…` | no |

So the rules now use forms that match (`Read`, `Write` and `Edit` on `**/.git/**`, `**/.kimi-code/**` and
`/home/kimi/.kimi-code/**`), keep four `Bash` rules for their literal forms only, and have no `Grep` or `Glob` rule.
The smoke run (`run-kimi.sh --smoke`) checks a matching and a non-matching form of each rule type and reads the vetoes
from the stream itself.

**The tools that remain** (seen in the smoke run of 2026-12-11 on Kimi Code 2.9.1: the export lists 26 built-in tools
when the tool selection starts and 21 once it has settled, without the five disabled ones):

| Tools | What they reach |
|---|---|
| `Bash` | Everything the container reaches: `/work`, the home volume, the network (D-1.1-k6). The main reach; the fence is the container and the launcher |
| `Read`, `Write`, `Edit`, `Glob`, `Grep`, `ReadMediaFile` | Files in the container, as `Bash` can; the deny rules catch slips on `.git/` and Kimi's state |
| `TaskList`, `TaskOutput`, `TaskStop` | `Bash` commands started in the background; they end with the container |
| `CronCreate`, `CronDelete`, `CronList` | Prompts scheduled later **in the same session** (their own description: tasks never carry over to a new session). Print mode ends the session and the launcher removes the container, so a scheduled prompt cannot fire in a later run |
| `CreateGoal`, `GetGoal`, `SetGoalBudget`, `UpdateGoal` | A goal the runtime pursues over several turns of the session; the run's time limit still ends it |
| `TodoList` | The session's own list |
| `AskUserQuestion`, `ExitPlanMode` | Questions to a user; print mode has none to answer |
| `select_tools` | Loads tools announced to the session; the five disabled tools were absent from the settled list, so it has nothing more to load (the source reading of 2.9.1) |

Each is session state in the home volume at most; none reaches the host beyond what `Bash` already reaches. A new
version is checked for new tools by the smoke run before it is pinned. **In print mode Kimi Code asks no question before a "dangerous" command, and nothing inside the
container replaces that question.** The fence is the container, the launcher and the reviews.

**Facts this rests on** (Kimi Code 2.9.1, checked on this host on 2026-12-10 and from the binary's embedded source):
the binary runs in a plain glibc container as the host user; project rules in the clone's `.kimi-code/` are not
applied (an untrusted workspace); managed rules and policy in root-owned, mode-644 files are enforced in print mode
("Blocked by managed policy"), and a file not owned by root or group- or other-writable is skipped; the CLI reads
`KIMI_DISABLE_TELEMETRY` and `KIMI_CODE_NO_AUTO_UPDATE`. The agent file's `disallowedTools`, the disabled tools and
the toolchain under these limits are shown by the self-test (with a fake `kimi`) and by the orchestrator's smoke run
with the real binary; where the smoke run sees no call of a disabled tool, the record says "no call of these names
occurred; their absence rests on the source reading of 2.9.1", never "refused". A new version is pinned only after a
smoke run on it.

**Rules that change** (in [How we work](/guide/workflow), the [operating model](/design/operating-model) and
`CLAUDE.md`):

- ADR 0017's rule change 4 gains a second builder: a builder is `opus-builder`, or Kimi through `scripts/run-kimi.sh`.
  A builder report must name the model of the plan's "Builder" field (or, for step two, Opus); a Kimi report is
  accepted only from a launcher run, with the version and model it recorded. There is no general-purpose fallback.
- The security tier gains `kimi/**`, `.kimi-code/**`, `.kimi/**`, `AGENTS.md` and `scripts/run-kimi.sh`. Kimi never
  builds a package that touches the tier list.
- A Kimi package follows its own order (run, `--check`, commit, the Kimi pre-evidence pass, step two, the evidence,
  the second pass), the one exception to the loop's order.
- New stop condition: a secret reached a third-party model host (stop, tell the owner, rotate it).
- Two new standing objects: the network `cubebi-kimi-net` (`10.246.16.0/24`, a bridge with outbound internet) and
  the container `cubebi-kimi-run`, outside `docker-compose.yml`; the launcher's probe and `--check` helpers join the
  same network for the length of their task (hard rule 1's wording).

**Risks.** A misled run can reach host services, other projects' published ports and the LAN (accepted, D-1.1-k6), and
could read and send Kimi's own token (rotated by signing in again). Outbound internet is open, so a run could put
fetched content in a patch; guarded by the protected floor, the scan, Fable's pass and the evidence check. A patch is
applied to the working tree before any review (that is what the pre-evidence pass reads), so **anything on the host
that loads the tree on a change** would run Kimi's code before that pass: a dev server (`npm run dev` in `web/` on
18453 or `docs/` on 18455 restarts on a changed `vite.config.js` and runs it) or an editor's ESLint or TypeScript
server (it runs `eslint.config.js` and the plugins it names). Guarded by the launcher, which refuses a run while
anything listens on 18453 or 18455 and does not apply the patch if something does when the run ends, and by the rule
that no dev server or editor runs on the repository from the run until the pass has ended (an editor the launcher
cannot see). Kimi's clone keeps a `.git` Kimi could write (a hook, `core.fsmonitor`, a `gitdir:` file); guarded by the
launcher removing `repo/` before it exits, and by the rule that no tool runs in or below a run folder's `repo/` or `check/`. The
policy fails open if its files are mis-owned; guarded by the check before every run. The CLI's behaviour belongs to one
version; guarded by the checksum pin and a smoke run on every version change. Two builder definitions could drift;
guarded by the byte-identical block, the self-test and CI.

The commands, names and exit codes are in the [configuration reference](/reference/configuration#kimi-launcher-run-kimi-sh).
