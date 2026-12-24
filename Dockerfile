# syntax=docker/dockerfile:1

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
# build context): the runtime apps with their packages, then the web bundle and built-in plugins.
RUN pnpm exec tsc -b apps/server apps/worker apps/plugin-host \
 && pnpm exec turbo run build --filter=@fdash-app/web --filter='./plugins/*'
# One bundled module per process, the web bundle, the plugins and the licence texts; no node_modules.
RUN node tooling/docker/stage-runtime.mjs /runtime --core-version "$FDASH_VERSION" \
 && chmod -R u=rwX,go=rX /runtime

# ---- rust-build: the executable of the Rust core and the licence texts of its crates ----
# The same Debian as the stage `image`, so the executable finds the C library it was linked against.
FROM rust:1.100.1-slim-trixie AS rust-build
WORKDIR /app/rust
# A layer of its own: it changes only with the version.
RUN cargo install --locked --features cli cargo-about@0.9.3 && rm -rf /usr/local/cargo/registry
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

# ---- rust-stage: the runtime of the Rust core; Node runs only its plugin hosts ----
FROM build AS rust-stage
COPY --from=rust-build /rust-core /rust-core
RUN node tooling/docker/stage-runtime.mjs /runtime-rust --rust-core /rust-core --core-version "$FDASH_VERSION" \
 && chmod -R u=rwX,go=rX /runtime-rust

# ---- image: what both images are, apart from the staged files ----
# Names its Debian, because the Rust core was linked on the same one.
FROM node:26-trixie-slim AS image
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

# ---- runtime-rust: the image that is published (`--target runtime-rust`, .github/workflows/image.yml) ----
FROM image AS runtime-rust
# Owned by root and read-only for the user fdash runs as.
COPY --from=rust-stage /runtime-rust ./
CMD ["/app/fdash-server"]

# ---- runtime: the image of the Node core, the last stage and so the default until that core goes ----
FROM image AS runtime
# Owned by root and read-only for the user fdash runs as.
COPY --from=build /runtime ./
CMD ["node", "apps/server/dist/main.js"]
