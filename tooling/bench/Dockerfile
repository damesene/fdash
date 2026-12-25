# The comparison of the cores on Linux (docs/benchmarks.md "Comparing the cores"): everything is built
# into the image, so the container only measures. Not an image to run fdash with.
#
#   docker build -f tooling/bench/Dockerfile -t fdash-bench .
#   docker run --rm --init -v fdash-bench:/bench fdash-bench            # the comparison
#   docker run --rm --init -v fdash-bench:/bench fdash-bench --smoke    # any option of bench:core
FROM rust:1.100.1-trixie AS rust
# For the plugins in Rust.
RUN rustup target add wasm32-unknown-unknown

FROM node:26-trixie
COPY --from=rust /usr/local/cargo /usr/local/cargo
COPY --from=rust /usr/local/rustup /usr/local/rustup
# RUSTUP_TOOLCHAIN: this one as it is; plugins/rust-toolchain.toml asks for more, which the user cannot install.
ENV RUSTUP_HOME=/usr/local/rustup RUSTUP_TOOLCHAIN=1.100.1 CARGO_HOME=/home/node/.cargo PATH=/usr/local/cargo/bin:$PATH
# For the C in `renditions`.
RUN apt-get update && apt-get install -y --no-install-recommends clang llvm && rm -rf /var/lib/apt/lists/*
RUN npm install --global pnpm@12.29.0 \
 && mkdir -p /app /bench && chown node:node /app /bench
# Data and results: a volume, because the container's own layers are slower than a disk.
VOLUME ["/bench"]
WORKDIR /app
USER node
COPY --chown=node:node . .
RUN pnpm install --frozen-lockfile \
 && pnpm exec tsc -b apps/server apps/worker apps/plugin-host tooling/bench \
 && pnpm exec turbo run build --filter="./plugins/*" \
 && pnpm build:rust
ENTRYPOINT ["pnpm", "bench:core", "--matrix", "--rust-binary", "rust/target/ship/release/fdash-server", \
  "--work-dir", "/bench/work", "--out-dir", "/bench/out"]
