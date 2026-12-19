import type { PathSegmentDto, VfsPathDto } from "@fdash/contracts";
import {
  type DomainError,
  type EntryName,
  entryNameFromBytes,
  entryNameToBytes,
  hasEscapedBytes,
  ok,
  parseEntryName,
  parseProviderId,
  parseRootId,
  type Result,
  VfsPath,
} from "@fdash/domain";

/**
 * Domain path to wire and storage form and back (ADR-0004). Shared by every boundary that carries
 * paths (HTTP and WebSocket transport, worker IPC, stored JSON) so the mapping exists once.
 *
 * A name is a string when it is valid UTF-8, `{ bytes }` (base64 of the raw bytes) otherwise.
 */
export function toPathDto(path: VfsPath): VfsPathDto {
  const segments = path.segments.map(toSegmentDto);
  const mount = path.mount;
  return mount === undefined
    ? { rootId: path.rootId, segments }
    : {
        rootId: path.rootId,
        mount: { source: toPathDto(mount.source), providerId: mount.providerId },
        segments,
      };
}

export function toSegmentDto(name: EntryName): PathSegmentDto {
  return hasEscapedBytes(name) ? { bytes: Buffer.from(entryNameToBytes(name)).toString("base64") } : name;
}

/** Validates a wire path with the domain rules (names, nesting limit, root id pattern). */
export function fromPathDto(dto: VfsPathDto): Result<VfsPath, DomainError> {
  const rootId = parseRootId(dto.rootId);
  if (!rootId.ok) {
    return rootId;
  }
  let root = VfsPath.root(rootId.value);
  if (dto.mount !== undefined) {
    const source = fromPathDto(dto.mount.source);
    if (!source.ok) {
      return source;
    }
    const providerId = parseProviderId(dto.mount.providerId);
    if (!providerId.ok) {
      return providerId;
    }
    const mounted = VfsPath.mountRoot({ source: source.value, providerId: providerId.value });
    if (!mounted.ok) {
      return mounted;
    }
    root = mounted.value;
  }
  const segments: EntryName[] = [];
  for (const segment of dto.segments) {
    const name = fromSegmentDto(segment);
    if (!name.ok) {
      return name;
    }
    segments.push(name.value);
  }
  return ok(VfsPath.inTree(root, segments));
}

export function fromSegmentDto(segment: PathSegmentDto): Result<EntryName, DomainError> {
  return typeof segment === "string"
    ? parseEntryName(segment)
    : entryNameFromBytes(new Uint8Array(Buffer.from(segment.bytes, "base64")));
}
