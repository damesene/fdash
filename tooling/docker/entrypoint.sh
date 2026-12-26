#!/bin/sh
# Entrypoint of the fdash image (brief 12 "Processes", 13 "Docker image").
#
# Started as root (the default): takes PUID and PGID (default 1000, the image's `node` user), gives
# the configuration folder (/config, or the folder of FDASH_CONFIG) to that user, then drops root
# with setpriv and runs the command as that user. Only the configuration folder is changed; the data
# roots are never touched, so files fdash writes there simply get PUID and PGID as their owner.
# Workers and plugin hosts are forked by the server and inherit the same user.
#
# Started with `--user uid:gid` (or compose `user:`): runs the command unchanged; PUID and PGID are
# ignored and the mounted /config must already be writable by that user.
set -eu

if [ "$(id -u)" != "0" ]; then
  exec "$@"
fi

PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
case "$PUID" in '' | *[!0-9]*) echo "fdash: PUID must be a number, got '$PUID'" >&2; exit 64 ;; esac
case "$PGID" in '' | *[!0-9]*) echo "fdash: PGID must be a number, got '$PGID'" >&2; exit 64 ;; esac
if [ "$PUID" -eq 0 ] || [ "$PGID" -eq 0 ]; then
  echo "fdash: refusing to run as root; set PUID and PGID to an unprivileged user" >&2
  exit 64
fi

config_dir="$(dirname "${FDASH_CONFIG:-/config/fdash.toml}")"
mkdir -p "$config_dir"
# Only entries that do not belong to PUID:PGID yet (after a change of PUID, or files restored from a
# backup), so a normal start changes nothing. A read-only mount is left as it is.
if ! find "$config_dir" \( ! -user "$PUID" -o ! -group "$PGID" \) -exec chown -h "$PUID:$PGID" {} + 2>/dev/null; then
  echo "fdash: could not give every entry of $config_dir to $PUID:$PGID; fdash may fail to write its state" >&2
fi

exec setpriv --reuid="$PUID" --regid="$PGID" --clear-groups --no-new-privs -- "$@"
