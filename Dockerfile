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
# The pnpm store lives in a build cache, never in a layer; the second install reuses it offline.
RUN --mount=type=cache,id=fdash-pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store
# Only the projects the image needs (the root `tsc -b` would also check e2e, which is not in the
# build context): the runtime apps with their packages, then the web bundle and built-in plugins.
RUN pnpm exec tsc -b apps/server apps/worker apps/plugin-host \
 && pnpm exec turbo run build --filter=@fdash-app/web --filter='./plugins/*'
# A fresh production install of the runtime apps' dependency closure: `pnpm install --prod` over the
# full install would keep every dev and web package in the virtual store.
RUN --mount=type=cache,id=fdash-pnpm-store,target=/pnpm-store \
    rm -rf node_modules apps/*/node_modules packages/*/node_modules plugins/*/node_modules tooling/*/node_modules \
 && CI=true pnpm install --frozen-lockfile --prod --offline --ignore-scripts --store-dir /pnpm-store \
      --filter=@fdash-app/server... --filter=@fdash-app/worker... --filter=@fdash-app/plugin-host... \
 && node tooling/docker/stage-runtime.mjs /runtime --core-version "$FDASH_VERSION" \
 && chmod -R u=rwX,go=rX /runtime

# ---- runtime: compiled code and runtime dependencies only ----
FROM node:26-slim AS runtime
ARG FDASH_VERSION=dev
ENV FDASH_VERSION=$FDASH_VERSION \
    NODE_ENV=production \
    FDASH_HOST=0.0.0.0 \
    FDASH_PORT=8080 \
    FDASH_CONFIG=/config/fdash.yaml \
    FDASH_WEB_DIR=/app/apps/web/dist
WORKDIR /app
# Owned by root and read-only for the user fdash runs as.
COPY --from=build /runtime ./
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
CMD ["node", "apps/server/dist/main.js"]
