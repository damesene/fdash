#!/usr/bin/env sh
# Builds the image and (re)starts the preview container on the internal network address.
# Serves only the generated dummy data in <repo>/.preview-data. Usage: tooling/preview/run-preview.sh [address:port]
set -eu
cd "$(dirname "$0")/../.."
BIND="${1:-10.102.0.10:8090}"
VERSION="$(git describe --tags --always --dirty)"
node tooling/preview/make-dummy-data.mjs .preview-data
docker build --build-arg FDASH_VERSION="$VERSION" -t fdash:preview .
docker rm -f fdash-preview >/dev/null 2>&1 || true
mkdir -p .preview-data/config
docker run -d --name fdash-preview --restart unless-stopped --user "$(id -u):$(id -g)" \
  -p "$BIND:8080" \
  -e FDASH_ROOTS="media=/data/media,backup=/data/backup:ro" \
  -e FDASH_LOG_LEVEL=info \
  -v "$PWD/.preview-data/media:/data/media" \
  -v "$PWD/.preview-data/backup:/data/backup:ro" \
  -v "$PWD/.preview-data/config:/config" \
  fdash:preview
echo "fdash $VERSION preview on http://$BIND"
