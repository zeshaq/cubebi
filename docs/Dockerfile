# Context is docs/ only. Keep both image pins in sync with proxy/Dockerfile.
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS site
WORKDIR /src/docs
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY .vitepress/config.mts .vitepress/
COPY index.md ./
COPY guide guide
COPY roadmap roadmap
COPY runbooks runbooks
COPY decisions decisions
COPY design design
COPY history history
COPY cloud-vs-core cloud-vs-core
COPY reference reference
RUN CUBEBI_OFFLINE_DOCS=1 npm run build

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY offline.Caddyfile /etc/caddy/Caddyfile
COPY --from=site /src/docs/.vitepress/dist /srv
USER 65534:65534
HEALTHCHECK --interval=15s --timeout=5s CMD curl -fsS -o /dev/null http://127.0.0.1:8080/ || exit 1
