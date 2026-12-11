# cubebi-kimi:local, the image Kimi Code runs in for scripts/run-kimi.sh (ADR 0026). Built only by
# `./scripts/run-kimi.sh --build`, from an export of HEAD:kimi (never the working tree), and labelled
# cubebi.kimi-tree=<git rev-parse HEAD:kimi>; the launcher refuses a run when the label is not HEAD's.
# Base image pinned by digest: Node 22.23.5, the platform's Node, on Debian bookworm (glibc 2.36; the Kimi binary
# needs at most GLIBC_2.28). Update together with docs/reference/versions.md.
FROM node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
# git for the clone, ca-certificates for Moonshot's API and npm, python3 for the launcher's helpers (tomllib, zipfile).
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates python3 \
 && rm -rf /var/lib/apt/lists/*
# The managed policy of Kimi Code. Kimi Code skips (with only a log warning) a file or folder that is not owned by
# uid 0 or is group- or other-writable, so both files and both folders are root's, 644 and 755; the launcher checks
# them before every run.
COPY --chown=0:0 --chmod=644 managed-config.toml /etc/kimi/code/config.toml
COPY --chown=0:0 --chmod=644 policy.toml /etc/kimi/code/policy.toml
# The agent file the run starts with (--agent-file /opt/cubebi/builder.md).
COPY --chown=0:0 --chmod=644 builder.md /opt/cubebi/builder.md
RUN chown 0:0 /etc/kimi /etc/kimi/code /opt/cubebi \
 && chmod 755 /etc/kimi /etc/kimi/code /opt/cubebi \
 && mkdir -p /home/kimi /work \
 && chmod 755 /home/kimi /work
# The Kimi binary is not in the image: the launcher mounts the pinned binary read-only at /usr/local/bin/kimi. The run
# starts with --user <host uid>:<host gid>, --read-only, --cap-drop ALL and no-new-privileges.
WORKDIR /work
