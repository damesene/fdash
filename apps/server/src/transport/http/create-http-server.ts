import { access } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import fastifyStatic from "@fastify/static";
import { SystemClock } from "@fdash/adapters-node";
import { type Clock, IdempotencyCache } from "@fdash/application";
import {
  API_PREFIX,
  API_VERSION,
  API_VERSION_HEADER,
  BUILD_VERSION_HEADER,
  decodeQuery,
} from "@fdash/contracts";
import { domainError } from "@fdash/domain";
import Fastify, { type FastifyInstance } from "fastify";
import type { Core } from "../../core/bootstrap.ts";
import { type EventSocketOptions, registerEventSocket } from "../ws/register-event-socket.ts";
import type { HttpContext } from "./register-route.ts";
import { sendError } from "./register-route.ts";
import { checkMutatingRequest } from "./request-guard.ts";
import { registerCoreRoutes } from "./routes/core-routes.ts";
import { registerDownloadJobRoutes } from "./routes/download-job-routes.ts";
import { registerFileRoutes } from "./routes/file-routes.ts";
import { registerJobRoutes } from "./routes/job-routes.ts";
import { registerPluginPackageRoutes } from "./routes/plugin-package-routes.ts";
import { registerPluginPageRoutes } from "./routes/plugin-page-routes.ts";
import { registerPluginRoutes } from "./routes/plugin-routes.ts";
import { registerSettingsRoutes } from "./routes/settings-routes.ts";
import { registerSystemRoutes } from "./routes/system-routes.ts";
import { registerUploadJobRoutes } from "./routes/upload-job-routes.ts";
import { registerUploadRoute } from "./routes/upload-route.ts";
import { registerUserDataStoreRoutes } from "./routes/user-data-store-routes.ts";
import { staticCacheControl } from "./static-cache.ts";

export interface HttpServerOptions {
  /** Used for the Origin check; `null` falls back to the request's Host header. */
  readonly publicUrl: string | null;
  /** Build version of the deployed application, announced to clients (C3). */
  readonly version: string;
  /** OS locations of the configured roots; redacted from error responses as a safety net. */
  readonly osPaths?: readonly string[];
  /** Time source for idempotency keys; the system clock by default. */
  readonly clock?: Clock;
  /** Built web app to serve (with SPA fallback); omitted in development and tests. */
  readonly staticDir?: string;
  /** Core events for `WS /api/v1/events`, and this server start's id (G36); no socket without. */
  readonly eventSocket?: Omit<EventSocketOptions, "build">;
}

/** Idempotency keys live this long (B3); retries after a lost response come within seconds. */
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;
const IDEMPOTENCY_MAX_KEYS = 10_000;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const INVALID_QUERY: Record<string, string> = Object.freeze({});

/**
 * The HTTP transport: a thin Fastify layer over the core. Knows nothing about how the core was
 * built, so a desktop shell can reuse the core with a different transport.
 */
export async function createHttpServer(core: Core, options: HttpServerOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: false,
    trustProxy: false,
    bodyLimit: 1024 * 1024,
    // Strict decoding (G42): `+` stays a plus, invalid UTF-8 escapes and repeated keys are refused.
    routerOptions: {
      // Parsing runs during routing, where a throw escapes; the onRequest hook answers the marker.
      querystringParser: (query) => decodeQuery(query) ?? INVALID_QUERY,
    },
  });
  const context: HttpContext = {
    core,
    publicUrl: options.publicUrl,
    osPaths: options.osPaths ?? [],
    idempotency: new IdempotencyCache({
      clock: options.clock ?? new SystemClock(),
      ttlMs: IDEMPOTENCY_TTL_MS,
      maxEntries: IDEMPOTENCY_MAX_KEYS,
    }),
  };

  // Every response names the API and build version, so any client notices a skew (C3).
  app.addHook("onSend", async (_request, reply, payload) => {
    reply.header(API_VERSION_HEADER, API_VERSION);
    reply.header(BUILD_VERSION_HEADER, options.version);
    return payload;
  });

  // CSRF and Origin rules for every state-changing request, whatever its target, before routing: also unknown
  // routes and routes registered outside `registerRoute` are covered (brief 12).
  app.addHook("onRequest", async (request, reply) => {
    if (request.query === INVALID_QUERY) {
      await sendError(reply, domainError("VALIDATION_ERROR", "Malformed query string"), context);
      return;
    }
    // Every state-changing request, whatever its target: the router normalises percent escapes and
    // absolute-form targets (`POST http://host/api/v1/...`), so matching the raw URL against the
    // API prefix could be bypassed (M1 recheck). Nothing outside the API accepts such methods.
    if (SAFE_METHODS.has(request.method)) return;
    const rejected = checkMutatingRequest(request, context.publicUrl);
    if (rejected !== undefined) {
      await sendError(reply, rejected, context);
    }
  });

  app.setErrorHandler((error, _request, reply) => {
    const status =
      typeof error === "object" && error !== null && "statusCode" in error ? Number(error.statusCode) : 500;
    if (status >= 400 && status < 500) {
      return sendError(reply, domainError("VALIDATION_ERROR", "Malformed request"), context);
    }
    core.logger.error("Unhandled error in HTTP handler", { error: String(error) });
    return sendError(reply, domainError("IO_ERROR", "Internal server error"), context);
  });

  registerCoreRoutes(app, context, options.version);
  registerFileRoutes(app, context);
  registerSettingsRoutes(app, context);
  registerUserDataStoreRoutes(app, context);
  registerJobRoutes(app, context);
  registerUploadRoute(app, context);
  registerUploadJobRoutes(app, context);
  registerDownloadJobRoutes(app, context);
  registerPluginRoutes(app, context);
  registerPluginPackageRoutes(app, context);
  registerPluginPageRoutes(app, context);
  registerSystemRoutes(app, context);
  if (options.eventSocket !== undefined) {
    await registerEventSocket(app, context, { ...options.eventSocket, build: options.version });
  }

  // Checked once at startup: the web build does not change while the server runs, and a check per
  // request would block the event loop on every SPA navigation.
  const staticDir = options.staticDir;
  const servesWeb =
    staticDir !== undefined &&
    (await access(join(staticDir, "index.html")).then(
      () => true,
      () => false,
    ));
  if (servesWeb) {
    await app.register(fastifyStatic, {
      root: staticDir,
      wildcard: false,
      setHeaders: (reply, path) => {
        reply.header("cache-control", staticCacheControl(relative(staticDir, path).split(sep).join("/")));
      },
    });
  }
  app.setNotFoundHandler((request, reply) => {
    const isApi = request.url === API_PREFIX || request.url.startsWith(`${API_PREFIX}/`);
    if (!isApi && request.method === "GET" && isNavigation(request.headers, request.url) && servesWeb) {
      return reply
        .type("text/html")
        .header("cache-control", staticCacheControl("index.html"))
        .sendFile("index.html");
    }
    return sendError(reply, domainError("NOT_FOUND", `No route ${request.method} ${request.url}`), context);
  });

  return app;
}

/**
 * Whether a request loads a page (SPA fallback to `index.html`) rather than an asset. A missing
 * asset, such as a code-split chunk of an older build, must be a 404 so the old client notices and
 * reloads, instead of receiving HTML it cannot run (G40).
 */
function isNavigation(
  headers: Readonly<Record<string, string | string[] | undefined>>,
  url: string,
): boolean {
  if (url.startsWith("/assets/")) return false;
  const destination = headers["sec-fetch-dest"];
  if (typeof destination === "string") return destination === "document";
  const accept = headers.accept;
  return typeof accept === "string" && accept.includes("text/html");
}
