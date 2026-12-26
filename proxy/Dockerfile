# cubebi-proxy (ADRs 0021 and 0022): Caddy serving the built React client, forwarding /api and /cubejs-api to the
# platform, and Keycloak's sign-in pages (/auth on 8080) and admin console (8081) to cubebi-keycloak.
# Build context: the repository root (docker-compose.yml), filtered by the root .dockerignore, which admits only
# platform/, web/ and proxy/ (never .env, backups/, .git or installed packages).
# Base images pinned by digest; update together with docs/reference/versions.md (the Node image also with
# platform/Dockerfile and scripts/test-api.sh).

# Stage 1: build the client from web/ on the pinned Node image. npm ci fails if package-lock.json is out of step.
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS client
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/client ./client
ARG VITE_DATAMESH_CATALOGUE_URL
RUN npm run build

# Stage 2: the official Caddy image (2.11.9, Alpine), with the configuration and the built files only.
FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY --chmod=0444 proxy/Caddyfile proxy/Caddyfile.https /etc/caddy/
COPY --chmod=0444 proxy/https-options-0.caddy proxy/https-options-1.caddy /etc/caddy/
COPY --chmod=0555 proxy/entrypoint.sh /usr/local/share/cubebi/entrypoint.sh
COPY --from=client /src/web/client/dist /srv
# Not root: the image's nobody user (65534). Port 8080 needs no capability, and the files above stay owned by root
# and read-only to it. Caddy's data and config folders are tmpfs mounts owned by this user (docker-compose.yml).
USER 65534:65534
EXPOSE 8080 8081 8443
# The health check asks for / with the app's public Host (127.0.0.1:<port>, from CUBEBI_PUBLIC_URL in the container's
# environment, read by the check's shell when it runs): on any other Host / is a 307, which curl -f would count as
# healthy without the client's files being served (plan 1.3 package 0). scripts/test-proxy.sh runs it.
HEALTHCHECK --interval=15s --timeout=5s CMD \
    if [ "${CUBEBI_PROXY_TLS-0}" = 1 ]; then \
      curl --noproxy '*' --connect-to ::127.0.0.1:8443 --cacert /run/tls/cert.pem -fsS -o /dev/null "$CUBEBI_PUBLIC_URL/" || exit 1; \
    else \
      curl -fsS -o /dev/null -H "Host: ${CUBEBI_PUBLIC_URL#http://}" http://127.0.0.1:8080/ || exit 1; \
    fi
ENTRYPOINT ["/bin/sh", "/usr/local/share/cubebi/entrypoint.sh"]
CMD []
