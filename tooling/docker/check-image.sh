#!/usr/bin/env bash
# Checks a built fdash image (CI job "Docker image", or locally after `docker build`):
#   1. its size stays under the budget of its platform (measured size plus a margin),
#      it ships the licence texts (ADR-0030; the staging step checks the full list) and a Node
#      that holds plugins;
#   2. it starts healthy with a read-only root filesystem, /tmp as tmpfs, no-new-privileges and
#      PUID/PGID, it lists a folder, a job worker makes a folder and copies a file, what the server
#      and the worker write gets that owner, and a built-in plugin works in its own host process
#      (a zip opened as a folder);
#   3. it starts healthy with `--user` instead (no root at all, PUID/PGID ignored) and comes back
#      after a controlled restart (exit code 75 and the restart policy, brief 8.4);
#   4. it refuses PUID 0;
#   5. `docker stop` ends it cleanly (exit code 0) well within Docker's 10 s timeout.
# Everything it creates is named fdash-check-<random> and removed at the end. No host port is
# published: requests run inside the container (node's fetch), so it never collides with anything.
#
# Usage: tooling/docker/check-image.sh <image> [summary-file]
set -euo pipefail

# Unpacked, with the Rust core, measured 2026-12-24 on the runners of run 51626166366: amd64 300 MB (base
# node:26-slim 256 MB, fdash 44 MB), arm64 321 MB (its base is larger: 278 MB). About 6 percent more allow normal
# growth of the base, whose tag moves; what fdash adds has its own budget in the staging (`release check-stage`).
declare -A IMAGE_BUDGETS_MB=([amd64]=320 [arm64]=340)
# Seconds from `docker run` to the health status "healthy"; measured about 1.5 s.
HEALTHY_BUDGET_S=20
# `docker stop` sends SIGTERM and kills after 10 s; a clean stop must be far quicker.
STOP_BUDGET_S=5

# A zip holding inside.txt, opened by the built-in archive-zip plugin.
ZIP_BASE64="UEsDBBQAAAAIAAqllV0YAS6eFQAAABMAAAAKAAAAaW5zaWRlLnR4dMtIzcnJV0grys9VKMlIVajKLOACAFBLAQIUAxQAAAAIAAqllV0YAS6eFQAAABMAAAAKAAAAAAAAAAAAAACAAQAAAABpbnNpZGUudHh0UEsFBgAAAAABAAEAOAAAAD0AAAAAAA=="

IMAGE="${1:?usage: check-image.sh <image> [summary-file]}"
SUMMARY="${2:-/dev/null}"
PREFIX="fdash-check-$RANDOM$RANDOM"
CONFIG="$PREFIX-config"
DATA="$PREFIX-data"
failures=0

cleanup() {
  docker rm -f "$PREFIX-size" "$PREFIX-a" "$PREFIX-b" "$PREFIX-c" >/dev/null 2>&1 || true
  docker volume rm "$CONFIG" "$DATA" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  failures=$((failures + 1))
}

# Runs JavaScript inside a container (the image has no curl): `in_container <name> <script>`.
in_container() {
  local name="$1" script="$2"
  shift 2
  docker exec "$name" node -e "$script" "$@"
}

wait_healthy() {
  local name="$1" started="$2" status
  for _ in $(seq 1 $((HEALTHY_BUDGET_S * 4))); do
    status="$(docker inspect -f '{{.State.Health.Status}}' "$name")"
    if [ "$status" = healthy ]; then
      echo $(( ($(date +%s%N) - started) / 1000000 ))
      return 0
    fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$name")" != true ]; then break; fi
    sleep 0.25
  done
  docker logs "$name" >&2 || true
  return 1
}

# ---- 1. size ----
# The bytes of its files as a tar. `docker image inspect` and `docker history` tell compressed or unpacked sizes,
# depending on the image store of the Docker at hand; this is the same everywhere.
docker create --name "$PREFIX-size" "$IMAGE" >/dev/null
size_bytes="$(docker export "$PREFIX-size" | wc -c)"
size_mb=$((size_bytes / 1000 / 1000))
arch="$(docker image inspect -f '{{.Architecture}}' "$IMAGE")"
IMAGE_BUDGET_MB="${IMAGE_BUDGETS_MB[$arch]:?no size budget for $arch}"
echo "Image $IMAGE ($arch): $size_mb MB unpacked (budget $IMAGE_BUDGET_MB MB)"
docker history --format '{{.Size}}\t{{.CreatedBy}}' "$IMAGE" | grep -v '^0B' | cut -c1-110
[ "$size_mb" -le "$IMAGE_BUDGET_MB" ] || fail "image is $size_mb MB, over the budget of $IMAGE_BUDGET_MB MB"
for text in /app/LICENSE /app/THIRD-PARTY-NOTICES.md /app/apps/web/dist/THIRD-PARTY-LICENSES.md \
  /app/plugins/renditions/dist/licenses/wasm-vips/LGPL-3.0.txt; do
  docker run --rm --entrypoint test "$IMAGE" -s "$text" || fail "the image has no $text"
done
# The image of the Rust core (target runtime-rust): its crates' texts, and no server or worker of Node.
if docker run --rm --entrypoint test "$IMAGE" -e /app/fdash-server; then
  for text in /app/THIRD-PARTY-LICENSES-RUST.md /app/licenses/rust-standard-library.html; do
    docker run --rm --entrypoint test "$IMAGE" -s "$text" || fail "the image has no $text"
  done
  for left in /app/apps/server /app/apps/worker; do
    docker run --rm --entrypoint test "$IMAGE" ! -e "$left" || fail "the image of the Rust core has $left"
  done
  echo "Executable: $(docker run --rm --entrypoint stat "$IMAGE" -c %s /app/fdash-server) bytes"
fi

# An older Node does not hold plugins, so their host would refuse to load any.
least="$(sed -n 's/^ *"node": ">=\([0-9.]*\)".*/\1/p' "$(dirname "$0")/../../package.json")"
version="$(docker run --rm --entrypoint node "$IMAGE" -p process.versions.node)"
echo "Node: $version (plugins need $least)"
[ -n "$least" ] && [ "$(printf '%s\n' "$least" "$version" | sort -V | head -n 1)" = "$least" ] \
  || fail "the image has Node $version, plugins need $least or newer"

# ---- 2. hardened start with PUID/PGID ----
docker volume create "$CONFIG" >/dev/null
docker volume create "$DATA" >/dev/null
# The data root belongs to the user fdash runs as, as it would on a real host.
docker run --rm -v "$DATA:/data" --entrypoint chown "$IMAGE" 1234:2345 /data
started="$(date +%s%N)"
docker run -d --name "$PREFIX-a" --read-only --tmpfs /tmp --security-opt no-new-privileges \
  -e PUID=1234 -e PGID=2345 -e FDASH_ROOTS=data=/data \
  -v "$CONFIG:/config" -v "$DATA:/data" "$IMAGE" >/dev/null
if healthy_ms="$(wait_healthy "$PREFIX-a" "$started")"; then
  echo "Healthy after $healthy_ms ms (read-only root, PUID 1234, PGID 2345)"
  owner="$(docker exec "$PREFIX-a" sh -c 'grep -E "^(Uid|Gid):" /proc/1/status | cut -f2 | tr "\n" " "')"
  [ "$owner" = "1234 2345 " ] || fail "the server runs as uid/gid '$owner', not 1234 2345"
  [ "$(docker exec "$PREFIX-a" stat -c %u:%g /config/fdash.db)" = 1234:2345 ] \
    || fail "/config/fdash.db is not owned by 1234:2345"
  # A file written by the server (upload) and a folder written by a job worker (mkdir job).
  in_container "$PREFIX-a" '
    const base = "http://127.0.0.1:8080/api/v1";
    const headers = { "X-Fdash": "1", Origin: "http://127.0.0.1:8080", "Content-Type": "application/json" };
    const call = async (method, path, body) => {
      const response = await fetch(base + path, { method, headers, body });
      if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
      return response.json();
    };
    (async () => {
      await call("PUT", "/fs/upload?dir=%2Fdata&name=uploaded.txt", "hello");
      const inData = (...segments) => ({ rootId: "data", segments });
      const run = async (kind, request) => {
        const plan = await call("POST", `/plans/${kind}`, JSON.stringify(request));
        let job = await call("POST", "/jobs", JSON.stringify({ planId: plan.id }));
        for (let i = 0; i < 100 && !["succeeded", "failed", "cancelled"].includes(job.status); i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          job = await call("GET", `/jobs/${job.id}`);
        }
        if (job.status !== "succeeded") throw new Error(`${kind} job ended ${job.status}`);
      };
      const listed = async (path) => {
        const { entries } = await call("GET", `/fs/list?path=${encodeURIComponent(path)}`);
        return entries.map((entry) => entry.displayName).sort().join(", ");
      };
      await run("mkdir", { parent: inData(), name: "made-by-job" });
      const copy = { kind: "copy", sources: [inData("uploaded.txt")], targetDir: inData("made-by-job"), conflictPolicy: "ask" };
      await run("transfer", copy);
      for (const [path, names] of [["/data", "made-by-job, uploaded.txt"], ["/data/made-by-job", "uploaded.txt"]]) {
        const found = await listed(path);
        if (found !== names) throw new Error(`${path} lists ${found}`);
      }
      // A built-in plugin in its own host process (Node permission model): open a zip as a folder.
      const zip = Buffer.from(process.argv[1], "base64");
      await call("PUT", "/fs/upload?dir=%2Fdata&name=check.zip", zip);
      await call("POST", "/mounts", JSON.stringify({ source: { rootId: "data", segments: ["check.zip"] } }));
      const inside = await listed("/data/check.zip//archive-zip.zip:/");
      if (inside !== "inside.txt") throw new Error(`the zip lists ${inside}`);
    })().catch((error) => { console.error(String(error)); process.exit(1); });
  ' "$ZIP_BASE64" || fail "upload, listing, jobs or zip plugin failed"
  copied="$(docker exec "$PREFIX-a" cat /data/made-by-job/uploaded.txt 2>/dev/null || true)"
  [ "$copied" = hello ] || fail "the copy holds '$copied', not 'hello'"
  for written in /data/uploaded.txt /data/made-by-job /data/made-by-job/uploaded.txt; do
    [ "$(docker exec "$PREFIX-a" stat -c %u:%g "$written" 2>/dev/null)" = 1234:2345 ] \
      || fail "$written is not owned by 1234:2345"
  done
  stop_started="$(date +%s%N)"
  docker stop "$PREFIX-a" >/dev/null
  stop_ms=$(( ($(date +%s%N) - stop_started) / 1000000 ))
  exit_code="$(docker inspect -f '{{.State.ExitCode}}' "$PREFIX-a")"
  echo "docker stop took $stop_ms ms, exit code $exit_code"
  [ "$exit_code" = 0 ] || fail "the server exited with $exit_code on SIGTERM"
  [ "$stop_ms" -le $((STOP_BUDGET_S * 1000)) ] || fail "docker stop took $stop_ms ms (budget ${STOP_BUDGET_S} s)"
else
  fail "the container did not become healthy within ${HEALTHY_BUDGET_S} s"
  healthy_ms="-"
  stop_ms="-"
fi

# ---- 3. --user instead of PUID/PGID, and a controlled restart ----
started="$(date +%s%N)"
docker run -d --name "$PREFIX-b" --read-only --tmpfs /tmp --user 1234:2345 --cap-drop ALL \
  --restart unless-stopped \
  -e FDASH_ROOTS=data=/data -v "$CONFIG:/config" -v "$DATA:/data" "$IMAGE" >/dev/null
if user_ms="$(wait_healthy "$PREFIX-b" "$started")"; then
  echo "Healthy after $user_ms ms with --user 1234:2345 and no capabilities"
  # A controlled restart (brief 8.4) exits with code 75; the restart policy starts the container
  # again, and the server answers with a new start id. The request runs inside the container that
  # restarts, so Docker may end it before it prints the answer: the restart is proven by the restart
  # count and a new start id, and the request fails only when the server refuses it.
  start_id_script='
    fetch("http://127.0.0.1:8080/api/v1/system/restart", { headers: { "X-Fdash": "1" } })
      .then((response) => response.json())
      .then((view) => process.stdout.write(view.startId))
      .catch((error) => { console.error(String(error)); process.exit(1); });
  '
  start_before="$(in_container "$PREFIX-b" "$start_id_script" || true)"
  refused="$(in_container "$PREFIX-b" '
    const base = "http://127.0.0.1:8080/api/v1";
    const headers = { "X-Fdash": "1", Origin: "http://127.0.0.1:8080", "Content-Type": "application/json" };
    fetch(base + "/system/restart", { method: "POST", headers, body: JSON.stringify({ mode: "now" }) })
      .then(async (response) => {
        if (!response.ok) process.stdout.write(`refused: ${response.status} ${await response.text()}`);
      })
      .catch(() => undefined);
  ' 2>/dev/null || true)"
  [ -z "$refused" ] || fail "the restart request was $refused"
  restarted=no
  for _ in $(seq 1 120); do
    if [ "$(docker inspect -f '{{.RestartCount}}' "$PREFIX-b")" -ge 1 ]; then restarted=yes; break; fi
    sleep 0.25
  done
  if [ "$restarted" = yes ] && wait_healthy "$PREFIX-b" "$(date +%s%N)" >/dev/null; then
    start_after="$(in_container "$PREFIX-b" "$start_id_script" || true)"
    if [ -n "$start_before" ] && [ -n "$start_after" ] && [ "$start_before" != "$start_after" ]; then
      echo "Restarted after a controlled restart (exit code 75) and healthy again with a new start id"
    else
      fail "the restarted server has no new start id (before '$start_before', after '$start_after')"
    fi
  else
    fail "the container did not come back after a controlled restart"
  fi
else
  fail "the container started with --user did not become healthy"
fi

# ---- 4. PUID 0 is refused ----
docker run --name "$PREFIX-c" -e PUID=0 "$IMAGE" >/dev/null 2>&1 || true
refused="$(docker inspect -f '{{.State.ExitCode}}' "$PREFIX-c")"
[ "$refused" = 64 ] || fail "PUID=0 was not refused (exit code $refused)"

{
  echo "### Docker image ($arch)"
  echo
  echo "| Check | Value | Budget |"
  echo "| --- | --- | --- |"
  echo "| Image size, unpacked | $size_mb MB | $IMAGE_BUDGET_MB MB |"
  echo "| Run to healthy (read-only root, PUID/PGID) | $healthy_ms ms | ${HEALTHY_BUDGET_S} s |"
  echo "| docker stop | $stop_ms ms | ${STOP_BUDGET_S} s |"
} >> "$SUMMARY"

if [ "$failures" -gt 0 ]; then
  echo "$failures check(s) failed" >&2
  exit 1
fi
echo "All image checks passed"
