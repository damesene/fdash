import { existsSync } from "node:fs";
import { join } from "node:path";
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
import type { HttpContext } from "./register-route.ts";
import { sendError } from "./register-route.ts";
import { checkMutatingRequest } from "./request-guard.ts";
import { registerCoreRoutes } from "./routes/core-routes.ts";
import { registerFileRoutes } from "./routes/file-routes.ts";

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

  // CSRF and Origin rules for every state-changing request to the API, before routing: also unknown
  // routes and routes registered outside `registerRoute` are covered (brief 12).
  app.addHook("onRequest", async (request, reply) => {
    if (request.query === INVALID_QUERY) {
      await sendError(reply, domainError("VALIDATION_ERROR", "Malformed query string"), context);
      return;
    }
    if (SAFE_METHODS.has(request.method)) return;
    // The router decodes percent escapes (`/%61pi/v1` is `/api/v1`), so the check looks at the
    // decoded path; a path that does not decode is checked too (M1-06).
    if (!isApiPath(request.url)) return;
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

  const staticDir = options.staticDir;
  if (staticDir !== undefined && existsSync(join(staticDir, "index.html"))) {
    await app.register(fastifyStatic, { root: staticDir, wildcard: false });
  }
  app.setNotFoundHandler((request, reply) => {
    const isApi = request.url === API_PREFIX || request.url.startsWith(`${API_PREFIX}/`);
    if (
      !isApi &&
      request.method === "GET" &&
      staticDir !== undefined &&
      existsSync(join(staticDir, "index.html"))
    ) {
      return reply.type("text/html").sendFile("index.html");
    }
    return sendError(reply, domainError("NOT_FOUND", `No route ${request.method} ${request.url}`), context);
  });

  return app;
}

function isApiPath(url: string): boolean {
  const [path = ""] = url.split("?");
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return true;
  }
  const lower = decoded.toLowerCase();
  return lower === API_PREFIX || lower.startsWith(`${API_PREFIX}/`);
}
