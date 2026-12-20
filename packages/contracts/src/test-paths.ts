import type { VfsPathDto } from "./common.ts";

/**
 * Test helper: the DTO of a simple text path (`/media/a/b`, `/media/a.zip//acme-zip.zip:/x`). No
 * escapes; the real parser is the domain's `VfsPath.parseText`.
 */
export function pathDto(text: string): VfsPathDto {
  const separator = text.lastIndexOf("//");
  if (separator === -1) {
    const [rootId = "", ...segments] = text.slice(1).split("/");
    return { rootId, segments: segments.filter((segment) => segment.length > 0) };
  }
  const source = pathDto(text.slice(0, separator));
  const rest = text.slice(separator + 2);
  const colon = rest.indexOf(":");
  return {
    rootId: source.rootId,
    mount: { source, providerId: rest.slice(0, colon) },
    segments: rest
      .slice(colon + 1)
      .split("/")
      .filter((segment) => segment.length > 0),
  };
}
