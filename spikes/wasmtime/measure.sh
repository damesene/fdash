#!/usr/bin/env sh
# In the image of ./Dockerfile. Options go to both runs (--smoke, --rounds, --reps).
set -u
bench() {
  pnpm bench:core --matrix --rust-binary rust/target/ship/release/fdash-server --work-dir /bench/work --out-dir /bench/out "$@"
}
all=checksum-big-file,thumbnails,plugin-start-checksum,plugin-start-renditions,plugins-at-rest
status=0
bench --cores rust,rust-wasm-node,rust-wasm-host --wasm-plugins /app/wasm/plugins \
  --wasm-host /app/wasm/fdash-wasm-host-trial --wasm-cache /bench/wasm-cache --only "$all" "$@" || status=1
bench --cores rust --only plugin-start-archive-zip,zip-list,zip-pack,zip-unpack "$@" || status=1
exit $status
