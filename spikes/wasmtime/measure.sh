#!/usr/bin/env sh
# In the image of ./Dockerfile. Its options go to the benchmark (--smoke, --rounds, --reps).
set -eu
starts=plugin-start-archive-zip,plugin-start-checksum,plugin-start-renditions
exec pnpm bench:core --matrix --rust-binary rust/target/ship/release/fdash-server \
  --work-dir /bench/work --out-dir /bench/out --cores rust,rust-wasm-node,rust-wasm-host \
  --wasm-plugins /app/wasm/plugins --wasm-host /app/wasm/fdash-wasm-host-trial --wasm-cache /bench/wasm-cache \
  --only "checksum-big-file,thumbnails,zip-list,zip-pack,zip-unpack,$starts,plugins-at-rest" "$@"
