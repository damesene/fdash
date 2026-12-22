import type {
  ByteSource,
  CancellationSignal,
  ContentRange,
  DownloadFile,
  FileContent,
  IdempotencyCache,
  PluginAsset,
  RenditionContent,
} from "@fdash-app/application";
import { type EntryDto, type JobDto, type Routes, routes, type StagedPluginDto } from "@fdash-app/contracts";
import { type DomainError, decodeSegment, type Entry, type JobId, ok, type Result } from "@fdash-app/domain";
import type { RouteInput } from "../dispatch/api-types.ts";
import type { HandlerContext } from "../dispatch/handler-context.ts";
import { idempotencyScope, readIdempotencyKey } from "../dispatch/idempotency.ts";
import { toEntryDto, toJobDto } from "../mapping/dto-mappers.ts";
import { pathFromQuery } from "../mapping/path-query.ts";
import { stagedToDto } from "../mapping/plugin-dto.ts";
import { FailedUpload, runRemembered } from "./upload-attempts.ts";

/** Chooses the part of a file to read once its size is known; the transport reads it from the request. */
export type RangePicker = (size: number) => Result<ContentRange | undefined, DomainError>;

/** Opens file content for the range the transport picks. */
type ContentOpener = (pick: RangePicker) => Promise<Result<FileContent, DomainError>>;

/** The stream routes with domain results; `createStreamApi` turns them into contract outcomes. */
export interface StreamHandlers {
  content(
    input: RouteInput<Routes["content"]>,
  ): Result<{ readonly open: ContentOpener; readonly disposition: "inline" | "attachment" }, DomainError>;
  capabilityContent(input: RouteInput<Routes["capabilityContent"]>): ContentOpener;
  /** `wanted()` turns false when the client went away: a render not yet started is dropped. */
  renditionContent(
    input: RouteInput<Routes["renditionContent"]>,
    wanted: () => boolean,
  ): Promise<Result<RenditionContent, DomainError>>;
  pluginAsset(
    input: RouteInput<Routes["pluginAsset"]>,
  ): Promise<Result<PluginAsset & { readonly file: string }, DomainError>>;
  downloadJob(input: RouteInput<Routes["downloadJob"]>): Promise<Result<DownloadFile, DomainError>>;
  upload(
    input: RouteInput<Routes["upload"]>,
    data: ByteSource | undefined,
    signal: CancellationSignal,
    sizeBytes: number | undefined,
  ): Promise<{ readonly result: Result<EntryDto, DomainError>; readonly replayed: boolean }>;
  sendUploadFile(
    input: RouteInput<Routes["sendUploadFile"]>,
    data: ByteSource | undefined,
    signal: CancellationSignal,
    sizeBytes: number | undefined,
  ): Promise<Result<{ job: JobDto }, DomainError>>;
  installPlugin(
    input: RouteInput<Routes["installPlugin"]>,
    data: ByteSource | undefined,
    sizeBytes: number | undefined,
  ): Promise<Result<StagedPluginDto, DomainError>>;
}

/**
 * The core side of the stream routes (F-19, ADR-0014): access checks and use case calls; the
 * transport moves the bytes.
 */
export function createStreamHandlers(
  { core }: HandlerContext,
  idempotency: IdempotencyCache<unknown>,
): StreamHandlers {
  const { useCases } = core;
  return {
    content: ({ identity, query }) => {
      const path = pathFromQuery(query.path);
      if (!path.ok) return path;
      return ok({
        open: (pick) => useCases.readContent.execute(identity, path.value, pick),
        disposition: query.disposition ?? "attachment",
      });
    },

    capabilityContent:
      ({ query }) =>
      (pick) =>
        useCases.readContentByCapability.execute(query.token, pick),

    renditionContent: ({ query }, wanted) => useCases.readRendition.execute(query.token, wanted),

    pluginAsset: async ({ identity, params }) => {
      const file = params["*"];
      const asset = await useCases.readPluginAsset.execute(identity, params.id, params.version, file);
      return asset.ok ? ok({ ...asset.value, file }) : asset;
    },

    downloadJob: ({ identity, params }) => useCases.openDownload.execute(identity, params.id as JobId),

    upload: async ({ identity, query, idempotencyKey }, data, signal, sizeBytes) => {
      const dir = pathFromQuery(query.dir);
      if (!dir.ok) return { result: dir, replayed: false };
      const name = decodeSegment(query.name);
      if (!name.ok) return { result: name, replayed: false };
      const upload = async (): Promise<Result<Entry, DomainError>> =>
        useCases.uploadFile.execute(identity, {
          dir: dir.value,
          name: name.value,
          data: data ?? emptySource(),
          conflict: query.conflict ?? "fail",
          signal,
          ...(sizeBytes === undefined ? {} : { expectedBytes: sizeBytes }),
        });
      const key = readIdempotencyKey(idempotencyKey);
      if (!key.ok) return { result: key, replayed: false };
      if (key.value === undefined) return { result: toEntry(await upload()), replayed: false };
      const scope = idempotencyScope(identity, routes.upload);
      const remembered = await runRemembered((attempt) =>
        idempotency.run(scope, key.value as string, JSON.stringify(query), async () => {
          attempt.ran = true;
          const written = await upload();
          // Only a finished upload is remembered (P-7). A failed one changed nothing (its
          // temporary file is gone), and its cause may be this attempt's own (a dropped body, a
          // full disk), so a retry with the same key must write again instead of replaying it.
          if (!written.ok) throw new FailedUpload(written.error);
          return written;
        }),
      );
      return { result: toEntry(remembered.result), replayed: !remembered.ran };
    },

    sendUploadFile: async ({ identity, params }, data, signal, sizeBytes) => {
      const result = await useCases.sendUploadFile.execute(
        identity,
        params.id as JobId,
        Number(params.index),
        data ?? emptySource(),
        signal,
        sizeBytes,
      );
      return result.ok ? ok({ job: toJobDto({ job: result.value }) }) : result;
    },

    installPlugin: async ({ identity, query }, data, sizeBytes) => {
      const staged = await useCases.stagePluginInstall.execute(identity, {
        fileName: query.name,
        ...(sizeBytes === undefined ? {} : { sizeBytes }),
        data: data ?? emptySource(),
      });
      return staged.ok ? ok(stagedToDto(staged.value)) : staged;
    },
  };
}

function toEntry(result: Result<Entry, DomainError>): Result<EntryDto, DomainError> {
  return result.ok ? ok(toEntryDto(result.value)) : result;
}

/** A request without a body: an empty file. */
async function* emptySource(): AsyncGenerator<Uint8Array> {
  yield new Uint8Array(0);
}
