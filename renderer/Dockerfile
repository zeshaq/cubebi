FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS client
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/client ./client
RUN npm run build

FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199
WORKDIR /app
COPY renderer/package*.json ./
RUN npm ci --no-audit --no-fund
COPY renderer/*.mjs ./
COPY --from=client /src/web/client/dist ./static
ENV HOME=/tmp
USER 1000:1000
CMD ["node","server.mjs"]
