# The platform service, and the migration runner of bi_app (`node dist/migrate-main.js`). Build context: the repository root (docker-compose.yml), filtered by the root .dockerignore,
# which admits only platform/ and web/. Until the proxy of task 1.1.5 exists, this image also builds and serves the
# React client from web/.
# Base image pinned by digest (Node 22.23.5); update together with docs/reference/versions.md and
# scripts/test-api.sh.
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS build
# npm ci only: it fails if package-lock.json is missing or out of step, so builds stay pinned.
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/client ./client
RUN npm run build
WORKDIR /src/platform
COPY platform/package.json platform/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY platform/tsconfig.json platform/tsconfig.build.json ./
COPY platform/src ./src
RUN npm run build

FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a
ENV NODE_ENV=production
WORKDIR /app
COPY platform/package.json platform/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /src/platform/dist ./dist
COPY --from=build /src/web/client/dist ./client/dist
# The migrations of bi_app, read by the runner (dist/migrate-main.js in the one-shot cubebi-migrate container, ADR 0020).
COPY platform/migrations ./migrations
# The image's own non-root user (uid 1000); the files above stay owned by root and read-only to it.
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "dist/server.js"]
