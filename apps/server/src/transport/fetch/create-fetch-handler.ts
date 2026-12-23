import { API_PREFIX, routes } from "@fdash-app/contracts";
import type { CoreApi } from "@fdash-app/core-api";
import { domainError } from "@fdash-app/domain";
import { FetchResponses } from "./fetch-responses.ts";
import { matchStreamRoute } from "./fetch-route-table.ts";
import { StaticFiles } from "./fetch-static.ts";
import { capabilityPreflight, serveStreamRoute } from "./fetch-stream-routes.ts";

export interface FetchHandlerOptions {
  /** Build version of the application, announced in every response (C3). */
  readonly version: string;
  /** The app's origin (`fdash://app` in the desktop app); mutating requests must come from it. */
  readonly appOrigin: string;
  /** The built web app to serve; omitted, only the API answers. */
  readonly staticDir?: string;
}

/** Answers one request of the fetch API (`Request` in, `Response` out). */
export type FetchHandler = (request: Request) => Promise<Response>;

/**
 * The core over the fetch API (`Request` to `Response`), for transports that hand requests over as
 * fetch objects: the desktop app's `fdash:` scheme. It serves what has to be a URL: the stream
 * routes of the contracts (file content with `Range`, capability URLs, renditions, plugin page
 * files, downloads, uploads) and the web app's files. JSON routes are not served here: the desktop
 * app carries them over its IPC channel (ADR-0006), so this handler answers them with 404.
 */
export function createFetchHandler(api: CoreApi, options: FetchHandlerOptions): FetchHandler {
  const responses = new FetchResponses(options.version);
  const statics = options.staticDir === undefined ? undefined : new StaticFiles(options.staticDir, responses);
  const context = { api, responses, appOrigin: options.appOrigin };
  const notFound = (request: Request, path: string) =>
    responses.error(api.errorBody(domainError("NOT_FOUND", `No route ${request.method} ${path}`)));

  return async (request) => {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === API_PREFIX || path.startsWith(`${API_PREFIX}/`)) {
      const routePath = path.slice(API_PREFIX.length);
      if (request.method === "OPTIONS" && routePath === routes.capabilityContent.path) {
        return capabilityPreflight(responses);
      }
      const route = matchStreamRoute(request.method, routePath);
      return route === undefined ? notFound(request, path) : serveStreamRoute(context, route, request);
    }
    if (statics !== undefined && (request.method === "GET" || request.method === "HEAD")) {
      const file = await statics.serve(path, request);
      if (file !== undefined) return file;
    }
    return notFound(request, path);
  };
}
