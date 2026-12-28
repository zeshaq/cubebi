# cubebi-db-setup (ADR 0022): the one-shot container that sets up Keycloak's role and database in cubebi-db on every
# `docker compose up`, before Keycloak starts. The script is built in (no container reads the working tree).
# Build context: this folder, filtered by db/setup/.dockerignore (an allow-list: setup.sh only).
# Base image: the pinned Postgres image of cubebi-db (its psql); update together with docker-compose.yml and
# docs/reference/versions.md.
FROM postgres:16-alpine@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d
# This helper starts as postgres and never needs to switch users.
RUN if apk info -e gosu; then apk del --no-network gosu; fi \
    && rm -f /usr/local/bin/gosu /usr/bin/gosu
COPY setup.sh /usr/local/share/cubebi/db-setup.sh
# Not root: the image's postgres user. It only runs psql against cubebi-db over the network.
USER postgres
ENTRYPOINT ["/bin/sh", "/usr/local/share/cubebi/db-setup.sh"]
CMD []
