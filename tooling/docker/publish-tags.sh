#!/usr/bin/env bash
# Joins the images of the platforms, pushed by digest (.github/workflows/image.yml), under tags. The tags
# come one per line on the standard input and may be in other registries, to which the images are copied.
#
# Usage: tooling/docker/publish-tags.sh <image@digest of amd64> <image@digest of arm64>
set -euo pipefail

usage="usage: publish-tags.sh <image@digest of amd64> <image@digest of arm64>"
AMD64="${1:?$usage}"
ARM64="${2:?$usage}"
for image in "$AMD64" "$ARM64"; do
  [[ "$image" =~ @sha256:[0-9a-f]{64}$ ]] || { echo "Not an image by its digest: '$image'" >&2; exit 64; }
done

mapfile -t tags < <(grep -v '^[[:space:]]*$')
[ "${#tags[@]}" -gt 0 ] || { echo "No tags were given" >&2; exit 64; }

# The platforms are read before a tag exists: a wrong or missing one must not be published.
expect() {
  local found
  # Attestations are entries for the platform unknown/unknown.
  found="$(docker buildx imagetools inspect --raw "$1" \
    | jq -r '[.manifests[]?.platform | "\(.os)/\(.architecture)" | select(. != "unknown/unknown")] | sort | join(" ")')"
  [ "$found" = "$2" ] || { echo "$1 holds '$found', not '$2'" >&2; exit 1; }
}
expect "$AMD64" linux/amd64
expect "$ARM64" linux/arm64

for tag in "${tags[@]}"; do
  docker buildx imagetools create --tag "$tag" "$AMD64" "$ARM64"
  expect "$tag" "linux/amd64 linux/arm64"
done
