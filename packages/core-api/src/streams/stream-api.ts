import type {
  ByteSource,
  CancellationSignal,
  DownloadFile,
  FileContent,
  PluginAsset,
  RenditionContent,
} from "@fdash-app/application";
import { type EntryDto, type JobDto, type Routes, routes, type StagedPluginDto } from "@fdash-app/contracts";
import { ok } from "@fdash-app/domain";
import type { ApiErrors } from "../dispatch/api-errors.ts";
import type { ApiOutcome, RouteInput } from "../dispatch/api-types.ts";
import type { RangePicker, StreamHandlers } from "./stream-handlers.ts";

/** Opens file content for the range the transport picks from its request (HTTP: `Range`). */
export type ContentReader = (pick: RangePicker) => Promise<ApiOutcome<FileContent>>;

/**
 * The core side of the routes whose bodies are raw bytes (F-19, ADR-0014), for every transport:
 * access checks, use case calls, DTO mapping, response validation and error bodies. The transport
 * validates the request with `CoreApi.prepare`, hands a request body in as a `ByteSource` and streams
 * a response's bytes out itself, so large data never passes through a message.
 */
export interface StreamApi {
  /** `GET /fs/content`: the file to read and how it is offered (`inline` or `attachment`). */
  content(
    input: RouteInput<Routes["content"]>,
  ): ApiOutcome<{ readonly read: ContentReader; readonly disposition: "inline" | "attachment" }>;
  /** `GET /fs/cap`: content a plugin page reads with a capability token (brief 8.7). */
  capabilityContent(input: RouteInput<Routes["capabilityContent"]>): ContentReader;
  /**
   * `GET /fs/rendition`: a rendition by its token (ADR-0034), from the cache or made now;
   * `wanted()` turns false when the client went away.
   */
  renditionContent(
    input: RouteInput<Routes["renditionContent"]>,
    wanted: () => boolean,
  ): Promise<ApiOutcome<RenditionContent>>;
  /** `GET /plugins/:id/:version/assets/*`: a file of a plugin page, with its name. */
  pluginAsset(
    input: RouteInput<Routes["pluginAsset"]>,
  ): Promise<ApiOutcome<PluginAsset & { readonly file: string }>>;
  /**
   * `GET /jobs/:id/download`: starts a download job and gives the bytes its plugin writes; a
   * consumer that stops reading early cancels it (`DownloadFile.cancel`).
   */
  downloadJob(input: RouteInput<Routes["downloadJob"]>): Promise<ApiOutcome<DownloadFile>>;
  /**
   * `PUT /fs/upload`: writes one file, at most once per idempotency key (ADR-0017). `replayed`: the
   * answer of an earlier request with the same key, the body left unread for the transport to drain.
   */
  upload(
    input: RouteInput<Routes["upload"]>,
    data: ByteSource | undefined,
    signal: CancellationSignal,
    sizeBytes: number | undefined,
  ): Promise<{ readonly outcome: ApiOutcome<EntryDto>; readonly replayed: boolean }>;
  /**
   * `PUT /jobs/:id/files/:index`: one file of an upload job (ADR-0029). `sizeBytes` is the
   * request's `Content-Length`, when it has one: it must be the file's announced size.
   */
  sendUploadFile(
    input: RouteInput<Routes["sendUploadFile"]>,
    data: ByteSource | undefined,
    signal: CancellationSignal,
    sizeBytes: number | undefined,
  ): Promise<ApiOutcome<{ job: JobDto }>>;
  /** `POST /plugins`: stages a package and answers what it asks for (OQ-4). */
  installPlugin(
    input: RouteInput<Routes["installPlugin"]>,
    data: ByteSource | undefined,
    sizeBytes: number | undefined,
  ): Promise<ApiOutcome<StagedPluginDto>>;
}

/** The stream handlers with contract error bodies and checked JSON responses. */
export function createStreamApi(handlers: StreamHandlers, errors: ApiErrors): StreamApi {
  const checked = <T>(contract: (typeof routes)[keyof typeof routes], value: T): ApiOutcome<T> => {
    const response = errors.response(contract, value);
    return response.ok ? ok(response.value as T) : errors.outcome(response);
  };
  return {
    content: (input) => {
      const opened = handlers.content(input);
      if (!opened.ok) return errors.outcome(opened);
      const { open, disposition } = opened.value;
      return ok({ read: async (pick) => errors.outcome(await open(pick)), disposition });
    },
    capabilityContent: (input) => {
      const open = handlers.capabilityContent(input);
      return async (pick) => errors.outcome(await open(pick));
    },
    renditionContent: async (input, wanted) => errors.outcome(await handlers.renditionContent(input, wanted)),
    pluginAsset: async (input) => errors.outcome(await handlers.pluginAsset(input)),
    downloadJob: async (input) => errors.outcome(await handlers.downloadJob(input)),
    upload: async (input, data, signal, sizeBytes) => {
      const { result, replayed } = await handlers.upload(input, data, signal, sizeBytes);
      return {
        outcome: result.ok ? checked(routes.upload, result.value) : errors.outcome(result),
        replayed,
      };
    },
    sendUploadFile: async (input, data, signal, sizeBytes) => {
      const result = await handlers.sendUploadFile(input, data, signal, sizeBytes);
      return result.ok ? checked(routes.sendUploadFile, result.value) : errors.outcome(result);
    },
    installPlugin: async (input, data, sizeBytes) => {
      const result = await handlers.installPlugin(input, data, sizeBytes);
      return result.ok ? checked(routes.installPlugin, result.value) : errors.outcome(result);
    },
  };
}
