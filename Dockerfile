# syntax=docker/dockerfile:1

# ---- build: install everything, compile, then keep production dependencies only ----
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
COPY e2e ./e2e
COPY tsconfig.json turbo.json playwright.config.ts ./
RUN pnpm install --frozen-lockfile
RUN pnpm build
RUN CI=true pnpm install --frozen-lockfile --prod --ignore-scripts
# Readable by the unprivileged runtime user whatever the permissions of the build context.
RUN chmod -R u=rwX,go=rX /app

# ---- runtime: compiled code and production dependencies, no build tools ----
FROM node:26-slim AS runtime
ARG FDASH_VERSION=dev
ENV FDASH_VERSION=$FDASH_VERSION \
    NODE_ENV=production \
    FDASH_HOST=0.0.0.0 \
    FDASH_PORT=8080 \
    FDASH_CONFIG=/config/fdash.yaml \
    FDASH_WEB_DIR=/app/apps/web/dist
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/server ./apps/server
COPY --from=build /app/apps/worker ./apps/worker
COPY --from=build /app/apps/plugin-host ./apps/plugin-host
# Built-in plugins: manifest and bundled server entry per folder (brief 8.3).
COPY --from=build /app/plugins ./plugins
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/package.json ./package.json
# State (configuration, settings, job database) lives in /config; it works without a mounted volume
# too, but then the state is lost with the container.
RUN mkdir -p /config && chown node:node /config
VOLUME ["/config"]
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.FDASH_PORT||8080)+'/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/server/dist/main.js"]
