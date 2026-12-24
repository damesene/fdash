#!/usr/bin/env sh
# Builds the image and (re)starts the preview container on the internal network address.
# Serves only the generated dummy data in <repo>/.preview-data. Also serves HTTPS on the next port with
# a development CA (needed for the service worker, PWA install and share target on a phone).
# Usage: tooling/preview/run-preview.sh [address:port]
# It runs the Rust core; FDASH_PREVIEW_CORE=node takes the image with the Node core.
set -eu
cd "$(dirname "$0")/../.."
BIND="${1:-10.102.0.10:8090}"
HOST="${BIND%:*}"
PORT="${BIND##*:}"
TLS_BIND="$HOST:$((PORT + 1))"
case "${FDASH_PREVIEW_CORE:-rust}" in
  rust) TARGET=runtime-rust ;;
  node) TARGET=runtime ;;
  *) echo "FDASH_PREVIEW_CORE must be rust or node" >&2; exit 64 ;;
esac
VERSION="$(git describe --tags --always --dirty)"
docker build --target "$TARGET" --build-arg FDASH_VERSION="$VERSION" -t fdash:preview .
# The data is reset only after the build, so the running preview keeps its folders until the restart.
node tooling/preview/make-dummy-data.mjs .preview-data
tooling/preview/make-dev-cert.sh .preview-data/tls "$HOST"
docker rm -f fdash-preview-tls fdash-preview >/dev/null 2>&1 || true
mkdir -p .preview-data/config
# Its own network, so the HTTPS proxy survives a controlled restart (exit code 75) of the preview
# container: a proxy sharing that container's network namespace loses it when the container restarts.
docker network inspect fdash-preview-net >/dev/null 2>&1 || docker network create fdash-preview-net >/dev/null
docker run -d --name fdash-preview --restart unless-stopped --user "$(id -u):$(id -g)" \
  --network fdash-preview-net -p "$BIND:8080" \
  -e FDASH_ROOTS="media=/data/media,backup=/data/backup:ro" \
  -e FDASH_LOG_LEVEL=info \
  -v "$PWD/.preview-data/media:/data/media" \
  -v "$PWD/.preview-data/backup:/data/backup:ro" \
  -v "$PWD/.preview-data/config:/config" \
  fdash:preview
# The HTTPS proxy reaches the preview container by name on the preview network. It runs the fdash
# image with another entrypoint, so it gets its own health check (the image's checks port 8080):
# the health route through the proxy, over its self-signed certificate.
docker run -d --name fdash-preview-tls --restart unless-stopped --user "$(id -u):$(id -g)" \
  --network fdash-preview-net -p "$TLS_BIND:8443" \
  --health-cmd "node -e \"require('node:https').get({host:'127.0.0.1',port:8443,path:'/api/v1/health',rejectUnauthorized:false},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))\"" \
  -v "$PWD/.preview-data/tls:/tls:ro" \
  -v "$PWD/tooling/preview/tls-proxy.mjs:/proxy/tls-proxy.mjs:ro" \
  --entrypoint node fdash:preview /proxy/tls-proxy.mjs /tls 8443 fdash-preview
echo "fdash $VERSION preview on http://$BIND and https://$TLS_BIND (CA: https://$TLS_BIND/fdash-dev-ca.crt)"
