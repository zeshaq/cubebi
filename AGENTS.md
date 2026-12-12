# CubeBI: note for coding agents other than Claude Code

The project's instructions for agents are in [`CLAUDE.md`](CLAUDE.md); the working rules are in
[`docs/guide/workflow.md`](docs/guide/workflow.md).

**Kimi Code builds here only as the agent `cubebi-builder`** ([`kimi/builder.md`](kimi/builder.md)), started by
[`scripts/run-kimi.sh`](scripts/run-kimi.sh) inside its slot's container `cubebi-kimi-runN` (N is 1, 2 or 3), on a
clone of one commit ([ADR 0026](docs/decisions/0026-kimi-second-builder.md), [ADR 0027](docs/decisions/0027-parallel-builders.md)).
A session that is not running as `cubebi-builder` inside `cubebi-kimi-runN` (for example the `kimi` CLI started in this folder on the host) is not a builder: it must not
change, create or delete files, run scripts, or touch Docker, git or the stack. It may answer questions by reading.
