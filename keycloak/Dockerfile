# Keycloak for CubeBI (ADR 0022): two images built from this file, both on the pinned Keycloak image.
#   target server  -> cubebi-keycloak:local  Keycloak in production mode, built once with the options below
#                                            (`kc.sh build`), started with `start --optimized`. Never start-dev.
#   target realm   -> cubebi-realm:local     the one-shot realm driver (keycloak/realm/), run after Keycloak is
#                                            healthy on every `docker compose up`; it uses the image's kcadm.sh.
# Build context: this folder, filtered by keycloak/.dockerignore (an allow-list: realm/ only). No secret is built in:
# passwords reach the containers through their environment at run time (docker-compose.yml).
# Base image pinned by its index digest (the tag 26.8.2 has been rebuilt; this digest is the rebuild 26.8.2-3);
# update together with docs/reference/versions.md.
FROM quay.io/keycloak/keycloak:26.8.2@sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3 AS builder
# Build-time options (Keycloak's containers guide): the database vendor, the health endpoints on the management port
# 9000 (never published or proxied), everything served under /auth, and the management endpoints at /.
ENV KC_DB=postgres \
    KC_HEALTH_ENABLED=true \
    KC_HTTP_RELATIVE_PATH=/auth \
    KC_HTTP_MANAGEMENT_RELATIVE_PATH=/
RUN /opt/keycloak/bin/kc.sh build

FROM quay.io/keycloak/keycloak:26.8.2@sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3 AS server
COPY --from=builder /opt/keycloak/ /opt/keycloak/
# Keycloak's own non-root user (1000), as in the base image.
USER 1000
ENTRYPOINT ["/opt/keycloak/bin/kc.sh"]
CMD ["start", "--optimized"]

FROM quay.io/keycloak/keycloak:26.8.2@sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3 AS realm
COPY realm/ /opt/cubebi/realm/
USER 1000
ENTRYPOINT ["/bin/bash", "/opt/cubebi/realm/driver.sh"]
CMD []
