/**
 * The core for another composition root in the same repository (the desktop app's core process,
 * ADR-0006): the shared core composition and the fetch transport, without Fastify. The desktop
 * app imports apps/server only through this entry.
 */
export {
  type CorePaths,
  type StartCoreOptions,
  type StartedCore,
  startCore,
} from "./composition/start-core.ts";
export {
  createFetchHandler,
  type FetchHandler,
  type FetchHandlerOptions,
} from "./transport/fetch/create-fetch-handler.ts";
