import type { PathSegmentDto, VfsPathDto } from "../common.ts";
import type { PathSegment, VfsPath } from "../generated/plugin-runtime-types.ts";

/**
 * The core wire path (`VfsPathDto`, nested mounts) and the plugin runtime path (`VfsPath` of the
 * WIT, a flat chain of mount steps, ADR-0023) describe the same locations; these convert losslessly
 * in both directions. Shape only: the domain still checks names and the nesting limit.
 */

export function toRuntimeSegment(segment: PathSegmentDto): PathSegment {
  return typeof segment === "string" ? { tag: "text", val: segment } : { tag: "bytes", val: segment.bytes };
}

export function fromRuntimeSegment(segment: PathSegment): PathSegmentDto {
  return segment.tag === "text" ? segment.val : { bytes: segment.val };
}

export function toRuntimePath(path: VfsPathDto): VfsPath {
  const segments = path.segments.map(toRuntimeSegment);
  if (path.mount === undefined) return { rootId: path.rootId, mounts: [], segments };
  const source = toRuntimePath(path.mount.source);
  const step = { source: source.segments, providerId: path.mount.providerId };
  return { rootId: path.rootId, mounts: [...source.mounts, step], segments };
}

export function fromRuntimePath(path: VfsPath): VfsPathDto {
  let current: VfsPathDto | undefined;
  for (const step of path.mounts) {
    const segments = step.source.map(fromRuntimeSegment);
    const source: VfsPathDto =
      current === undefined
        ? { rootId: path.rootId, segments }
        : { rootId: path.rootId, mount: current.mount, segments };
    current = { rootId: path.rootId, mount: { source, providerId: step.providerId }, segments: [] };
  }
  const segments = path.segments.map(fromRuntimeSegment);
  return current === undefined ? { rootId: path.rootId, segments } : { ...current, segments };
}
