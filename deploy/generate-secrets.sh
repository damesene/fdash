#!/usr/bin/env sh
# Generates the three Authelia secrets of the example (deploy/compose.yml) into authelia/secrets/,
# with Authelia's own random generator. Existing secrets are kept: changing the storage encryption
# key makes Authelia's existing database unreadable.
# Usage: ./generate-secrets.sh [authelia image]
set -eu
cd "$(dirname "$0")"
IMAGE="${1:-authelia/authelia:4.39}"
mkdir -p authelia/secrets
chmod 700 authelia/secrets
for name in jwt_secret session_secret storage_encryption_key; do
  if [ -s "authelia/secrets/$name" ]; then
    echo "authelia/secrets/$name exists, kept"
    continue
  fi
  docker run --rm "$IMAGE" authelia crypto rand --length 64 --charset alphanumeric \
    | sed -n 's/^Random Value: //p' | tr -d '\n' > "authelia/secrets/$name"
  [ -s "authelia/secrets/$name" ] || { echo "could not generate $name" >&2; exit 1; }
  chmod 600 "authelia/secrets/$name"
  echo "authelia/secrets/$name created"
done
