import { access } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import fastifyStatic from "@fastify/static";
import { SystemClock } from "@fdash-app/adapters-node";
import type { Clock } from "@fdash-app/application";
import {
  API_PREFIX,
  API_VERSION,
  API_VERSION_HEADER,
  BUILD_VERSION_HEADER,
  decodeQuery,
} from "@fdash-app/contracts";
import { type Core, createCoreApi, JSON_ROUTE_NAMES } from "@fdash-app/core-api";
import { domainError } from "@fdash-app/domain";
import Fastify, { type FastifyInstance } from "fastify";
import { type EventSocketOptions, registerEventSocket } from "../ws/register-event-socket.ts";
import { type HttpContext, registerRoute, sendError } from "./register-route.ts";
import { checkMutatingRequest } from "./request-guard.ts";
import { registerDownloadJobRoutes } from "./routes/download-job-routes.ts";
import { registerFileRoutes } from "./routes/file-routes.ts";
import { registerPluginPackageRoutes } from "./routes/plugin-package-routes.ts";
import { registerPluginPageRoutes } from "./routes/plugin-page-routes.ts";
import { registerRenditionRoutes } from "./routes/rendition-routes.ts";
import { registerUploadJobRoutes } from "./routes/upload-job-routes.ts";
import { registerUploadRoute } from "./routes/upload-route.ts";
import { APP_HEADERS, DEFAULT_CSP } from "./security-headers.ts";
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

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const INVALID_QUERY: Record<string, string> = Object.freeze({});

/**
 * The HTTP transport: a thin Fastify layer over the transport-neutral core API (`@fdash-app/core-api`).
 * It owns only what is HTTP: routing, headers, the CSRF and Origin rules, status codes, streamed
 * bodies, WebSocket framing and the web app's files. Knows nothing about how the core was built,
 * so a desktop shell can serve the same core API over a different transport.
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
  const api = createCoreApi(core, {
    version: options.version,
    clock: options.clock ?? new SystemClock(),
    ...(options.osPaths === undefined ? {} : { osPaths: options.osPaths }),
  });
  const context: HttpContext = { api, publicUrl: options.publicUrl };

  // Every response names the API and build version, so any client notices a skew (C3). One that
  // set no Content-Security-Policy of its own (JSON, errors) gets the one that allows nothing.
  app.addHook("onSend", async (_request, reply, payload) => {
    reply.header(API_VERSION_HEADER, API_VERSION);
    reply.header(BUILD_VERSION_HEADER, options.version);
    if (!reply.hasHeader("content-security-policy")) reply.header("content-security-policy", DEFAULT_CSP);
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

  for (const name of JSON_ROUTE_NAMES) registerRoute(app, context, name);
  // The stream routes: their bytes bypass JSON (F-19).
  registerFileRoutes(app, context);
  registerUploadRoute(app, context);
  registerUploadJobRoutes(app, context);
  registerDownloadJobRoutes(app, context);
  registerPluginPackageRoutes(app, context);
  registerPluginPageRoutes(app, context);
  registerRenditionRoutes(app, context);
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
        reply.headers(APP_HEADERS);
        reply.header("cache-control", staticCacheControl(relative(staticDir, path).split(sep).join("/")));
      },
    });
  }
  app.setNotFoundHandler((request, reply) => {
    const isApi = request.url === API_PREFIX || request.url.startsWith(`${API_PREFIX}/`);
    if (!isApi && request.method === "GET" && isNavigation(request.headers, request.url) && servesWeb) {
      return reply
        .type("text/html")
        .headers(APP_HEADERS)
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
