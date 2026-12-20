# The browser of ./scripts/test-ui.sh (plan 1.1 package 9, ADR 0037): the Node image pinned in scripts/test-api.sh (the same
# tag and digest), with Alpine's Chromium and one font. test-ui.sh checks this file against an allow-list before every
# build: comments, this one FROM, and "RUN apk add --no-cache <names>". Anything else is refused, a continued line too.
# Chromium's version is the one Alpine's branch serves when the layer is built: each run prints it, and no check may depend
# on it. The build after "test-ui.sh --clean" takes the current one.
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a
RUN apk add --no-cache chromium font-dejavu
