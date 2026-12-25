#!/usr/bin/env bash
# Verifies the example deployment end to end on a machine with Docker (README "Verifying the
# example"). It builds the image from this repository, starts a copy of deploy/ under a test domain
# (no hosts file needed: curl resolves the names to 127.0.0.1), and checks that:
#   1. an unauthenticated request to fdash is redirected to the Authelia portal, and the API answers
#      nothing without a session;
#   2. a wrong password is refused;
#   3. after logging in with Authelia, fdash's health and a root listing are reachable;
#   4. fdash publishes no port on the host and sits only on the internal network.
#
# The copy differs from deploy/ only where a test needs it: the domain, Caddy's local certificate
# authority instead of public certificates, one host port on 127.0.0.1, the data folders, and PUID
# and PGID set to the caller (so every file it creates can be removed without root).
# Everything it creates is named fdash-verify-<random> and removed at the end (--keep keeps it).
#
# Usage: deploy/verify.sh [--keep]
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
PREFIX="fdash-verify-$RANDOM$RANDOM"
DOMAIN="fdash-verify.test"
PORT="${FDASH_VERIFY_PORT:-18086}"
WORK="$REPO/.test-tmp/$PREFIX"
IMAGE="$PREFIX:latest"
KEEP="${1:-}"
FILES="https://files.$DOMAIN:$PORT"
AUTH="https://auth.$DOMAIN:$PORT"
CURL=(curl -sk --max-time 10 --resolve "files.$DOMAIN:$PORT:127.0.0.1" --resolve "auth.$DOMAIN:$PORT:127.0.0.1")
failures=0

compose() {
  docker compose --project-directory "$WORK" -f "$WORK/compose.yml" "$@"
}

cleanup() {
  if [ "$KEEP" = "--keep" ]; then
    echo "Kept: project $PREFIX in $WORK, image $IMAGE"
    return
  fi
  compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  docker image rm "$IMAGE" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

pass() { echo "PASS: $*"; }
fail() {
  echo "FAIL: $*" >&2
  failures=$((failures + 1))
}

echo "Building $IMAGE"
docker build -q -t "$IMAGE" "$REPO" >/dev/null

# ---- a copy of the example, adapted to the test ----
mkdir -p "$WORK"
cp -R "$REPO/deploy/." "$WORK/"
rm -rf "$WORK/authelia/secrets" "$WORK/fdash-config"
mkdir -p "$WORK/media/Documents" "$WORK/backup" "$WORK/fdash-config"
echo "verification file" > "$WORK/media/Documents/verify-me.txt"
for file in "$WORK/compose.yml" "$WORK/Caddyfile" "$WORK/authelia/configuration.yml"; do
  sed -i \
    -e "s#https://auth.example.com#$AUTH#g" \
    -e "s#https://files.example.com#$FILES#g" \
    -e "s#example\.com#$DOMAIN#g" \
    "$file"
done
sed -i \
  -e "s#^name: fdash#name: $PREFIX#" \
  -e "s#image: damson/fdash:0.10#image: $IMAGE#" \
  -e "s#- \"80:80\"#- \"127.0.0.1:$PORT:443\"#" \
  -e "/- \"443:443\"/d" \
  -e "/- \"443:443\/udp\"/d" \
  -e "s#/srv/media:#./media:#" \
  -e "s#/srv/backup:#./backup:#" \
  -e "s#PUID: \"1000\"#PUID: \"$(id -u)\"#" \
  -e "s#PGID: \"1000\"#PGID: \"$(id -g)\"#" \
  "$WORK/compose.yml"
# The example must name the published image, and the test must run the one it built.
grep -q "image: $IMAGE\$" "$WORK/compose.yml" || {
  echo "verify: deploy/compose.yml does not name damson/fdash:0.10, so the built image would not be tested" >&2
  exit 1
}
# Certificates from Caddy's own local authority: the test domain is not public.
printf '{\n\tlocal_certs\n}\n\n' | cat - "$WORK/Caddyfile" > "$WORK/Caddyfile.new"
mv "$WORK/Caddyfile.new" "$WORK/Caddyfile"

"$WORK/generate-secrets.sh" >/dev/null
password="$(docker run --rm authelia/authelia:4.39 authelia crypto rand --length 24 --charset alphanumeric | sed -n 's/^Random Value: //p')"
hash="$(docker run --rm authelia/authelia:4.39 authelia crypto hash generate argon2 --password "$password" | sed -n 's/^Digest: //p')"
sed -i "s#REPLACE-WITH-ARGON2ID-HASH#$hash#" "$WORK/authelia/users_database.yml"

echo "Starting project $PREFIX on 127.0.0.1:$PORT"
compose up -d --quiet-pull >/dev/null 2>&1 || { compose logs; exit 1; }

ready=""
for _ in $(seq 1 60); do
  if "${CURL[@]}" -o /dev/null -w '%{http_code}' "$AUTH/api/health" | grep -q 200 \
    && [ "$(docker inspect -f '{{.State.Health.Status}}' "$(compose ps -q fdash)")" = healthy ]; then
    ready=yes
    break
  fi
  sleep 1
done
if [ -z "$ready" ]; then
  compose logs --tail 50 >&2
  fail "the stack did not become ready within 60 s"
  exit 1
fi

# ---- 1. unauthenticated ----
read -r code location < <("${CURL[@]}" -o /dev/null -H 'Accept: text/html' -w '%{http_code} %{redirect_url}\n' "$FILES/")
if [ "$code" = 302 ] && [[ "$location" == "$AUTH/"* ]]; then
  pass "an unauthenticated browser request is redirected to $AUTH/"
else
  fail "unauthenticated request: expected 302 to $AUTH/, got $code $location"
fi
code="$("${CURL[@]}" -o /dev/null -w '%{http_code}' "$FILES/api/v1/roots")"
if [ "$code" != 200 ]; then
  pass "the API answers $code without a session"
else
  fail "the API answered 200 without a session"
fi

# ---- 2. wrong password ----
code="$("${CURL[@]}" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
  -d '{"username":"alice","password":"wrong-password","keepMeLoggedIn":false}' "$AUTH/api/firstfactor")"
if [ "$code" = 401 ]; then pass "a wrong password is refused"; else fail "wrong password: got $code"; fi

# ---- 3. authenticated ----
jar="$WORK/cookies.txt"
code="$("${CURL[@]}" -o /dev/null -w '%{http_code}' -c "$jar" -H 'Content-Type: application/json' \
  -d "{\"username\":\"alice\",\"password\":\"$password\",\"keepMeLoggedIn\":false,\"targetURL\":\"$FILES/\"}" \
  "$AUTH/api/firstfactor")"
if [ "$code" = 200 ]; then pass "logged in with Authelia"; else fail "login: got $code"; fi
health="$("${CURL[@]}" -b "$jar" "$FILES/api/v1/health")"
if [[ "$health" == *'"status":"ok"'* ]]; then pass "fdash health through the proxy: $health"; else fail "health: $health"; fi
roots="$("${CURL[@]}" -b "$jar" "$FILES/api/v1/roots")"
if [[ "$roots" == *'"media"'* && "$roots" == *'"backup"'* ]]; then pass "roots listed"; else fail "roots: $roots"; fi
listing="$("${CURL[@]}" -b "$jar" "$FILES/api/v1/fs/list?path=%2Fmedia%2FDocuments")"
if [[ "$listing" == *'verify-me.txt'* ]]; then pass "the media root lists its files"; else fail "listing: $listing"; fi
page="$("${CURL[@]}" -b "$jar" -o /dev/null -w '%{http_code}' "$FILES/")"
if [ "$page" = 200 ]; then pass "the web app loads"; else fail "web app: got $page"; fi

# ---- 3b. plugin pages: sandboxed frames send no cookies, so Authelia lets two routes through ----
# A built-in plugin's page file loads without a session (it holds no user data).
# The version comes from the manifest, so a plugin release does not break the check.
viewer_version="$(node -p 'require(process.argv[1]).version' "$REPO/plugins/text-viewer/manifest.json")"
code="$("${CURL[@]}" -o /dev/null -w '%{http_code}' "$FILES/api/v1/plugins/text-viewer/$viewer_version/assets/dist/ui/index.html")"
if [ "$code" = 200 ]; then pass "a plugin page file loads without a session"; else fail "plugin page file: got $code"; fi
# A capability URL reaches fdash without a session, and fdash refuses a forged token itself.
code="$("${CURL[@]}" -o /dev/null -w '%{http_code}' "$FILES/api/v1/fs/cap?token=forged")"
# (400 for a token it cannot read, 403 for one that fails its signature; a 302 would be Authelia.)
if [ "$code" = 400 ] || [ "$code" = 403 ]; then pass "fdash refuses a forged capability token ($code)"; else fail "forged capability token: got $code"; fi
# Everything else of the plugin API still needs a session.
code="$("${CURL[@]}" -o /dev/null -w '%{http_code}' "$FILES/api/v1/plugins")"
if [ "$code" != 200 ]; then pass "the plugin list still needs a session ($code)"; else fail "the plugin list answered 200 without a session"; fi

# ---- 4. no published port, internal network only ----
fdash_id="$(compose ps -q fdash)"
bindings="$(docker inspect -f '{{json .HostConfig.PortBindings}}' "$fdash_id")"
published="$(docker port "$fdash_id" || true)"
if [ -z "$published" ] && { [ "$bindings" = "{}" ] || [ "$bindings" = "null" ]; }; then
  pass "fdash publishes no port on the host"
else
  fail "fdash publishes ports: $published $bindings"
fi
networks="$(docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}' "$fdash_id")"
if [ "$networks" = "${PREFIX}_backend " ]; then
  pass "fdash is only on the internal network ${PREFIX}_backend"
else
  fail "fdash networks: $networks"
fi

if [ "$failures" -gt 0 ]; then
  echo "$failures check(s) failed" >&2
  compose logs --tail 30 >&2
  exit 1
fi
echo "All deployment checks passed"
