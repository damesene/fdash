# syntax=docker/dockerfile:1

# ---- rust-tools: Rust, and what collects the licence texts of crates ----
# The same Debian as the stage `runtime`, so the core's executable finds the C library it was linked against.
FROM rust:1.100.1-slim-trixie AS rust-tools
# A layer of its own: it changes only with the version.
RUN cargo install --locked --features cli cargo-about@0.9.3 && rm -rf /usr/local/cargo/registry

# ---- rust-build: the executable of the core and the licence texts of its crates ----
FROM rust-tools AS rust-build
WORKDIR /app/rust
COPY rust ./
# The cache keeps the crates of others; ours are always built, because cargo goes by file times and a
# checkout can bring files older than the last build.
RUN --mount=type=cache,id=fdash-cargo-registry,target=/usr/local/cargo/registry \
    --mount=type=cache,id=fdash-cargo-target,target=/app/rust/target \
    find crates -type f -exec touch {} + \
 && cargo build --release --locked --package fdash-server \
 && mkdir -p /rust-core/licenses \
 && cp target/release/fdash-server /rust-core/ \
 && cargo about generate --locked --fail --manifest-path crates/server/Cargo.toml \
      --output-file /rust-core/THIRD-PARTY-LICENSES-RUST.md about.hbs \
 && cp "$(rustc --print sysroot)/share/doc/rust/COPYRIGHT-library.html" \
      /rust-core/licenses/rust-standard-library.html

# ---- plugins-build: the built-in plugins in Rust, WebAssembly for every platform, and their licence texts ----
FROM rust-tools AS plugins-build
# The toolchain of the image, without the components plugins/rust-toolchain.toml adds for development.
ENV RUSTUP_TOOLCHAIN=$RUST_VERSION
RUN rustup target add wasm32-unknown-unknown
# For the C in `renditions`: clang compiles it for WebAssembly, llvm-ar archives it.
RUN apt-get update && apt-get install -y --no-install-recommends clang llvm && rm -rf /var/lib/apt/lists/*
COPY --from=node:26-trixie-slim /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY packages/contracts/wit ./packages/contracts/wit
COPY packages/fdash-plugin-sdk ./packages/fdash-plugin-sdk
COPY tooling/rust ./tooling/rust
COPY tooling/rust-plugins ./tooling/rust-plugins
COPY plugins ./plugins
# Not the registry of the stage above: both run at the same time, and the lock of cargo lies outside this folder.
RUN --mount=type=cache,id=fdash-cargo-registry-plugins,target=/usr/local/cargo/registry \
    node tooling/rust-plugins/build-plugins.mjs \
 && node tooling/rust-plugins/licence-texts.mjs

# ---- build: install everything, compile, then stage the runtime files ----
FROM node:26-slim AS build
# One build id for the web bundle and the server, so clients can tell a new version (ADR-0015).
ARG FDASH_VERSION=dev
ENV VITE_FDASH_BUILD=$FDASH_VERSION
WORKDIR /app
RUN npm install --global pnpm@12.29.0
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY apps ./apps
COPY packages ./packages
COPY plugins ./plugins
COPY tooling ./tooling
COPY templates/plugin/package.json ./templates/plugin/package.json
COPY tsconfig.json turbo.json ./
# Shipped with the runtime (ADR-0030; the staging's check-stage refuses a tree without them).
COPY LICENSE THIRD-PARTY-NOTICES.md ./
# The pnpm store lives in a build cache, never in a layer.
RUN --mount=type=cache,id=fdash-pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store
# Only the projects the image needs (the root `tsc -b` would also check e2e, which is not in the
# build context): the plugin host with its packages, then the web bundle and the built-in plugins
# but those in Rust, which come from their own stage.
RUN pnpm exec tsc -b apps/plugin-host \
 && pnpm exec turbo run build --filter=@fdash-app/web --filter='./plugins/*' \
      --filter='!@fdash-app/plugin-archive-zip' --filter='!@fdash-app/plugin-checksum' \
      --filter='!@fdash-app/plugin-renditions'
COPY --from=plugins-build /app/plugins/archive-zip/dist ./plugins/archive-zip/dist
COPY --from=plugins-build /app/plugins/checksum/dist ./plugins/checksum/dist
COPY --from=plugins-build /app/plugins/renditions/dist ./plugins/renditions/dist
# The core, the bundled plugin host, the web bundle, the plugins and the licence texts; no node_modules.
COPY --from=rust-build /rust-core /rust-core
RUN node tooling/docker/stage-runtime.mjs /runtime --rust-core /rust-core --core-version "$FDASH_VERSION" \
 && chmod -R u=rwX,go=rX /runtime

# ---- runtime: the image; its Node runs only plugin hosts, the health check and the checks of the image ----
# Names its Debian, because the core was linked on the same one.
FROM node:26-trixie-slim AS runtime
ARG FDASH_VERSION=dev
ENV FDASH_VERSION=$FDASH_VERSION \
    NODE_ENV=production \
    FDASH_HOST=0.0.0.0 \
    FDASH_PORT=8080 \
    FDASH_CONFIG=/config/fdash.yaml \
    FDASH_WEB_DIR=/app/apps/web/dist
WORKDIR /app
COPY --chmod=0755 tooling/docker/entrypoint.sh /usr/local/bin/fdash-entrypoint
# State (configuration, settings, job database, installed plugins) lives in /config; it works
# without a mounted volume too, but then the state is lost with the container.
RUN mkdir -p /config && chown node:node /config
VOLUME ["/config"]
EXPOSE 8080
# Starts as root only to apply PUID and PGID, then drops to that user (tooling/docker/entrypoint.sh);
# `--user` skips that step. The server is the main process and handles SIGTERM itself.
ENTRYPOINT ["/usr/local/bin/fdash-entrypoint"]
STOPSIGNAL SIGTERM
# Startup to a healthy server takes under a second (docs/testing.md "Startup measurement"); the start
# period leaves room for a slow disk or a first start that migrates the job database.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=1s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.FDASH_PORT||8080)+'/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# Owned by root and read-only for the user fdash runs as.
COPY --from=build /runtime ./
CMD ["/app/fdash-server"]
