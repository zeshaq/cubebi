# cubebi-cube (ADR 0024): unmodified Cube Core with this folder's configuration and data model built in, so the
# running Cube never reads the working tree. Both Cube services (cube and cube-refresh) run this image as
# cubebi-cube:local. A change to cube.js or model/ goes live with `docker compose up -d --build`, which rebuilds the
# image and recreates both containers; ./scripts/verify.sh checks that the running files equal the tree.
# Build context: this folder, filtered by cube/.dockerignore (an allow-list: cube.js and model/ only).
# Base image pinned by digest; update together with docs/reference/versions.md.
FROM cubejs/cube:v1.8.35@sha256:00e19f87245dc1936f4bccbeac4827f82fb0b55904536370f21ebc7bbccabb4f
COPY cube.js /cube/conf/cube.js
COPY model /cube/conf/model
