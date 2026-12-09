#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
test -f Dockerfile
test "$(grep -c '^FROM node:20-alpine AS node$' Dockerfile)" -eq 1
set -- --file - --tag highlander-command-staging:local
if [ -n "${HIGHLANDER_STAGING_CA:-}" ]; then
  test -f "$HIGHLANDER_STAGING_CA"
  set -- "$@" --secret "id=staging_ca,src=$HIGHLANDER_STAGING_CA"
fi
# Reuse the application build with the Node 24 runtime and flock needed by staging.
# The optional, public CA is for managed build proxies. TLS verification stays enabled.
sed -e 's/^FROM node:20-alpine AS node$/FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS node/' \
    -e '/^RUN apk upgrade/i\
RUN --mount=type=secret,id=staging_ca,required=false if [ -s /run/secrets/staging_ca ]; then cat /run/secrets/staging_ca >> /etc/ssl/certs/ca-certificates.crt; fi\nENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt
' \
    -e 's/^RUN apk add --no-cache jemalloc su-exec$/RUN apk add --no-cache jemalloc su-exec util-linux/' \
    Dockerfile | docker build "$@" .
