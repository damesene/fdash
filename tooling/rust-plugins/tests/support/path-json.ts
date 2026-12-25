import type { JsonValue, PathSegment, VfsPath } from "@fdash-app/plugin-sdk/server";

/** A path as task input (plain JSON; the SDK's path types are interfaces without an index). */
export function pathJson(path: VfsPath): JsonValue {
  const segment = (part: PathSegment): JsonValue => ({ tag: part.tag, val: part.val });
  return {
    rootId: path.rootId,
    mounts: path.mounts.map((mount) => ({ source: mount.source.map(segment), providerId: mount.providerId })),
    segments: path.segments.map(segment),
  };
}
