import type { PluginGuestCall, PluginRendition } from "@fdash-app/application";
import type { pluginRuntime } from "@fdash-app/contracts";
import { type DomainError, domainError, err, ok, RENDITION_FORMATS, type Result } from "@fdash-app/domain";
import type { PluginHostProcess } from "./plugin-host-process.ts";
import { toRuntimeSegment } from "./runtime-mapping.ts";
import { streamBytes } from "./stream-bytes.ts";

type RenderCall = Extract<PluginGuestCall, { method: "renditions.render" }>;

/** Longest placeholder value kept (a ThumbHash is about 25 bytes, 36 in base64). */
const MAX_PLACEHOLDER = 256;
/** Largest edge a plugin may claim for its image. */
const MAX_DIMENSION = 65_535;

/**
 * `renditions.render` (WIT `renditions`, ADR-0034) on a plugin process: the file is served to the
 * plugin's `source.read` under the call's source id while the call runs, the answer is checked
 * (an accepted format, sane dimensions, a short placeholder) and its image comes as the plugin's
 * stream.
 */
export async function callRendition(
  host: PluginHostProcess,
  call: RenderCall,
  caller: { readonly userId: string; readonly displayName: string },
  timeoutMs: number | undefined,
): Promise<Result<PluginRendition, DomainError>> {
  const source = call.source.id;
  host.rememberMount(source, call.source.source);
  try {
    const request: pluginRuntime.RenditionRequest = {
      renditionId: call.renditionId,
      source,
      sourceName: toRuntimeSegment(call.sourceName),
      sourceSize: call.sourceSize,
      maxEdge: call.maxEdge,
      formats: [...call.formats],
    };
    const answer = await host.callWithStream(
      "renditions.render",
      (id) => ({ call: { id, caller }, request }),
      caller,
      timeoutMs,
      (value) => (value as pluginRuntime.Rendition).bytes,
    );
    if (!answer.ok) return answer;
    const rendition = answer.value.value as pluginRuntime.Rendition;
    const { stream } = answer.value;
    const invalid = (reason: string) => {
      stream?.cancel();
      return err(
        domainError("PLUGIN_ERROR", `The plugin answered an invalid rendition: ${reason}`, {
          pluginId: host.pluginId,
        }),
      );
    };
    if (stream === undefined) return invalid("no image");
    const format = RENDITION_FORMATS.find((candidate) => candidate === rendition.format);
    if (format === undefined || !call.formats.includes(format)) return invalid(`format ${rendition.format}`);
    const dimension = (value: number) => Number.isInteger(value) && value >= 1 && value <= MAX_DIMENSION;
    if (!dimension(rendition.width) || !dimension(rendition.height)) return invalid("dimensions");
    const { sourceSize } = rendition;
    // Any size up to the dimension limit: the plugin read it from the file, the core only passes it on.
    if (sourceSize !== undefined && (!dimension(sourceSize.width) || !dimension(sourceSize.height))) {
      return invalid("source size");
    }
    const placeholder = rendition.placeholder;
    if (
      placeholder !== undefined &&
      (placeholder.value.length > MAX_PLACEHOLDER || placeholder.format.length > 32)
    ) {
      return invalid("placeholder");
    }
    return ok({
      format,
      width: rendition.width,
      height: rendition.height,
      ...(sourceSize === undefined
        ? {}
        : { sourceSize: { width: sourceSize.width, height: sourceSize.height } }),
      ...(placeholder === undefined
        ? {}
        : { placeholder: { format: placeholder.format, value: placeholder.value } }),
      bytes: streamBytes(stream, host.pluginId),
    });
  } finally {
    host.forgetMount(source);
  }
}
