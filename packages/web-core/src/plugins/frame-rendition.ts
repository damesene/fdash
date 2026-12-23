import type { FileHintDto, FRAME_RPC } from "@fdash-app/contracts";

/** What a page's `rendition.url` call answers (capability `frame.renditions`). */
export type FrameRenditionAnswer = ReturnType<(typeof FRAME_RPC)["rendition.url"]["result"]["parse"]>;

/**
 * A file's hint (`POST /fs/hints`) as a viewer page's rendition (ADR-0034, viewer use): the
 * rendition's capability URL (`url` builds it from the hint's token) and size bucket while a
 * rendition plugin covers the file and has not failed on it; the placeholder and the source's
 * pixel size whenever the core holds them. An unreadable file, no rendition plugin or a failed
 * rendition answer no URL: the page shows the original.
 */
export function frameRendition(
  hint: FileHintDto | undefined,
  url: (token: string) => string,
): FrameRenditionAnswer {
  const rendition = hint?.rendition;
  if (rendition === undefined || hint?.error !== undefined) return {};
  const { token, edge, placeholder, pixelSize } = rendition;
  const usable = (rendition.state === "ready" || rendition.state === "available") && token !== undefined;
  return {
    ...(usable ? { url: url(token), ...(edge === undefined ? {} : { edge }) } : {}),
    ...(pixelSize === undefined ? {} : { pixelSize: { ...pixelSize } }),
    ...(placeholder === undefined ? {} : { placeholder: { ...placeholder } }),
  };
}
