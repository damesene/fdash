import type { PluginModule, pluginRuntime } from "@fdash-app/contracts";
import type { CallContext } from "./call-context.ts";
import { pluginError } from "./plugin-error.ts";
import { pumpOut } from "./streams.ts";
import { readSource } from "./vfs-support.ts";

type Host = Parameters<PluginModule["create"]>[0];

/** The file a rendition is made of, read at any offset through fdash; the plugin never gets an OS path. */
export interface RenditionSource {
  readonly name: pluginRuntime.PathSegment;
  readonly size: number;
  /** Up to `length` bytes from `offset`; fewer only at the end of the file. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** What fdash asks for: the longest edge in pixels and the formats it accepts, best first. */
export interface RenditionAsk {
  readonly renditionId: string;
  /** The image's longer edge is at most this; a smaller source is not enlarged. */
  readonly maxEdge: number;
  readonly formats: readonly pluginRuntime.RasterFormat[];
}

/** A finished rendition: its encoded image and, ideally, a tiny placeholder fdash shows first. */
export interface RenditionImage {
  readonly format: pluginRuntime.RasterFormat;
  readonly width: number;
  readonly height: number;
  /**
   * The source image's own size in pixels, when the plugin read it (plugin API 0.5, ADR-0034 viewer use):
   * fdash hands it to viewers, which zoom by it and load the original only when it is larger.
   */
  readonly sourceSize?: pluginRuntime.PixelSize;
  /** A ThumbHash (`format: "thumbhash"`, base64) of the image, shown while it loads. */
  readonly placeholder?: pluginRuntime.Placeholder;
  readonly bytes: Uint8Array;
}

/**
 * Makes a smaller image of a file (plugin API 0.5, capability `renditions`, manifest
 * `contributes.renditions`). Runs one at a time per plugin in the plugin's host process within
 * the render timeout; fdash caches the result and an expected failure (throw `pluginError` with
 * `unsupported`, `invalidInput` or `notFound`), so a file is not tried again until it changes.
 */
export type RenditionHandler = (
  source: RenditionSource,
  ask: RenditionAsk,
  ctx: CallContext,
) => RenditionImage | Promise<RenditionImage>;

/** The guest `renditions` export over the plugin's handlers. */
export function renditionsExport(
  host: Host,
  handlers: Readonly<Record<string, RenditionHandler>>,
  context: (call: pluginRuntime.CallInfo) => CallContext,
): pluginRuntime.GuestRenditions {
  return {
    async render(call, request) {
      const handler = Object.hasOwn(handlers, request.renditionId)
        ? handlers[request.renditionId]
        : undefined;
      if (handler === undefined)
        throw pluginError("unsupported", `Unknown rendition '${request.renditionId}'`);
      const source: RenditionSource = {
        name: request.sourceName,
        size: request.sourceSize,
        read: (offset, length) => readSource(host, call.id, request.source, offset, length),
      };
      const ask = { renditionId: request.renditionId, maxEdge: request.maxEdge, formats: request.formats };
      const image = await handler(source, ask, context(call));
      const stream = await host.bytes.open(call.id);
      pumpOut(host, stream, single(image.bytes)).catch(() => undefined);
      return {
        format: image.format,
        width: image.width,
        height: image.height,
        ...(image.sourceSize === undefined
          ? {}
          : { sourceSize: { width: image.sourceSize.width, height: image.sourceSize.height } }),
        ...(image.placeholder === undefined ? {} : { placeholder: image.placeholder }),
        bytes: stream,
      };
    },
  };
}

async function* single(bytes: Uint8Array): AsyncIterable<Uint8Array> {
  yield bytes;
}
