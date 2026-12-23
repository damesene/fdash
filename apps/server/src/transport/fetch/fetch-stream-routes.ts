import type { ApiError } from "@fdash-app/contracts";
import type { CoreApi } from "@fdash-app/core-api";
import { displayName } from "@fdash-app/domain";
import { CONTENT_SECURITY_HEADERS, contentDisposition } from "../http/content-headers.ts";
import {
  CAPABILITY_CONTENT_HEADERS,
  CAPABILITY_PREFLIGHT_HEADERS,
  PLUGIN_ASSET_CACHE,
  PLUGIN_ASSET_HEADERS,
  pluginAssetType,
} from "../http/plugin-page-headers.ts";
import { RENDITION_HEADERS, RENDITION_TYPES, renditionCacheControl } from "../http/rendition-headers.ts";
import { answerContent } from "../shared/content-answer.ts";
import { startSource } from "../shared/started-source.ts";
import { checkAppRequest } from "./app-request-guard.ts";
import { type FetchResponses, requestBytes, requestLength, streamBody } from "./fetch-responses.ts";
import { apiRequestOf, type MatchedRoute, requestMetaOf } from "./fetch-route-table.ts";

export interface StreamRouteContext {
  readonly api: CoreApi;
  readonly responses: FetchResponses;
  /** The app's origin; a mutating request from another origin is refused (brief 12). */
  readonly appOrigin: string;
}

/**
 * The stream routes of the contracts (F-19) over the fetch API, with the same headers, `Range`
 * support and CSRF and Origin rules as the HTTP server's routes (`transport/http/routes`): the
 * desktop app serves them through its `fdash:` scheme.
 */
export async function serveStreamRoute(
  context: StreamRouteContext,
  route: MatchedRoute,
  request: Request,
): Promise<Response> {
  const { api, responses } = context;
  const url = new URL(request.url);
  const head = request.method === "HEAD";
  const fail = (error: ApiError, headers: Readonly<Record<string, string>> = {}) =>
    responses.error(error, headers);
  const input = apiRequestOf(url, request.headers, route.params);
  const meta = requestMetaOf(request.headers);
  const guard = () => {
    const rejected = checkAppRequest(request.headers, context.appOrigin);
    return rejected === undefined ? undefined : fail(api.errorBody(rejected));
  };
  switch (route.name) {
    case "content": {
      const prepared = await api.prepare("content", input, meta);
      if (!prepared.ok) return fail(prepared.error, CONTENT_SECURITY_HEADERS);
      const content = api.streams.content(prepared.value);
      if (!content.ok) return fail(content.error, CONTENT_SECURITY_HEADERS);
      return contentResponse(
        context,
        request,
        content.value.read,
        content.value.disposition,
        CONTENT_SECURITY_HEADERS,
      );
    }
    case "capabilityContent": {
      const prepared = await api.prepare("capabilityContent", input, meta);
      if (!prepared.ok) return fail(prepared.error, CAPABILITY_CONTENT_HEADERS);
      const read = api.streams.capabilityContent(prepared.value);
      return contentResponse(context, request, read, "inline", CAPABILITY_CONTENT_HEADERS);
    }
    case "renditionContent": {
      const prepared = await api.prepare("renditionContent", input, meta);
      if (!prepared.ok) return fail(prepared.error, RENDITION_HEADERS);
      const rendition = await api.streams.renditionContent(prepared.value, () => !request.signal.aborted);
      if (!rendition.ok) {
        // A failure that will not change (no rendition for this file) may be remembered briefly.
        const cache: Record<string, string> =
          rendition.error.error.code === "UNSUPPORTED" ? { "cache-control": "private, max-age=300" } : {};
        return fail(rendition.error, { ...RENDITION_HEADERS, ...cache });
      }
      const { info, bytes, maxAgeSeconds } = rendition.value;
      const headers = {
        ...RENDITION_HEADERS,
        "content-type": RENDITION_TYPES[info.format],
        "cache-control": renditionCacheControl(maxAgeSeconds),
        "x-fdash-rendition-size": `${info.width}x${info.height}`,
      };
      if (head) return responses.respond(200, headers);
      const started = await startSource(bytes);
      if (!started.ok) return fail(api.errorBody(started.error), RENDITION_HEADERS);
      return responses.respond(200, headers, streamBody(started.value));
    }
    case "pluginAsset": {
      const prepared = await api.prepare("pluginAsset", input, meta);
      if (!prepared.ok) return fail(prepared.error, PLUGIN_ASSET_HEADERS);
      const asset = await api.streams.pluginAsset(prepared.value);
      if (!asset.ok) return fail(asset.error, PLUGIN_ASSET_HEADERS);
      const headers = {
        ...PLUGIN_ASSET_HEADERS,
        "content-type": pluginAssetType(asset.value.file),
        "content-length": String(asset.value.size),
        "cache-control": PLUGIN_ASSET_CACHE,
      };
      if (head) return responses.respond(200, headers);
      const started = await startSource(asset.value.data);
      if (!started.ok) return fail(api.errorBody(started.error), PLUGIN_ASSET_HEADERS);
      return responses.respond(200, headers, streamBody(started.value));
    }
    case "downloadJob": {
      const prepared = await api.prepare("downloadJob", input, meta);
      if (!prepared.ok) return fail(prepared.error, CONTENT_SECURITY_HEADERS);
      const file = await api.streams.downloadJob(prepared.value);
      if (!file.ok) return fail(file.error, CONTENT_SECURITY_HEADERS);
      // The client going away (also while the job waits for a worker) cancels the job.
      request.signal.addEventListener("abort", () => file.value.cancel(), { once: true });
      const started = await startSource(file.value.bytes);
      if (!started.ok) return fail(api.errorBody(started.error), CONTENT_SECURITY_HEADERS);
      const headers = {
        ...CONTENT_SECURITY_HEADERS,
        "content-type": file.value.mime,
        "content-disposition": contentDisposition("attachment", displayName(file.value.fileName)),
        "cache-control": "no-store",
      };
      return responses.respond(
        200,
        headers,
        streamBody(started.value, () => file.value.cancel()),
      );
    }
    case "upload": {
      const refused = guard();
      if (refused !== undefined) return refused;
      const prepared = await api.prepare("upload", input, meta);
      if (!prepared.ok) return fail(prepared.error);
      const { outcome } = await api.streams.upload(
        prepared.value,
        requestBytes(request),
        request.signal,
        requestLength(request.headers),
      );
      return outcome.ok ? responses.json(200, outcome.value) : fail(outcome.error);
    }
    case "sendUploadFile": {
      const refused = guard();
      if (refused !== undefined) return refused;
      const prepared = await api.prepare("sendUploadFile", input, meta);
      if (!prepared.ok) return fail(prepared.error);
      const outcome = await api.streams.sendUploadFile(
        prepared.value,
        requestBytes(request),
        request.signal,
        requestLength(request.headers),
      );
      return outcome.ok ? responses.json(200, outcome.value) : fail(outcome.error);
    }
    case "installPlugin": {
      const refused = guard();
      if (refused !== undefined) return refused;
      const prepared = await api.prepare("installPlugin", input, meta);
      if (!prepared.ok) return fail(prepared.error);
      const staged = await api.streams.installPlugin(
        prepared.value,
        requestBytes(request),
        requestLength(request.headers),
      );
      return staged.ok ? responses.json(200, staged.value) : fail(staged.error);
    }
  }
}

/** The answer to a CORS preflight of a capability URL (a fetch with a `Range` header). */
export function capabilityPreflight(responses: FetchResponses): Response {
  return responses.respond(204, CAPABILITY_PREFLIGHT_HEADERS);
}

async function contentResponse(
  context: StreamRouteContext,
  request: Request,
  read: Parameters<typeof answerContent>[0],
  disposition: "inline" | "attachment",
  headers: Readonly<Record<string, string>>,
): Promise<Response> {
  const { responses, api } = context;
  const answer = await answerContent(read, {
    range: request.headers.get("range") ?? undefined,
    head: request.method === "HEAD",
    disposition,
    cacheControl: "private, no-cache",
  });
  if (answer.kind === "unsatisfiable") return responses.respond(416, { ...headers, ...answer.headers });
  if (answer.kind === "failed") {
    const body = answer.error.from === "api" ? answer.error.body : api.errorBody(answer.error.error);
    return responses.error(body, headers);
  }
  const all = { ...headers, ...answer.headers };
  return responses.respond(answer.status, all, answer.body === undefined ? null : streamBody(answer.body));
}
