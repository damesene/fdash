import type { PathSegmentDto, VfsPathDto } from "@fdash-app/contracts";
import {
  type DomainError,
  domainError,
  type EntryName,
  entryNameFromBytes,
  entryNameToBytes,
  err,
  hasEscapedBytes,
  ok,
  parseEntryName,
  parseProviderId,
  parseRootId,
  type Result,
  VfsPath,
} from "@fdash-app/domain";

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

/**
 * One name, one wire form (G43): a string must be well-formed Unicode (no lone surrogates, which
 * other languages and SQLite TEXT cannot keep), and `{ bytes }` must not be valid UTF-8 (that name
 * is sent as a string). Anything else is `INVALID_NAME`, so two spellings never name one file.
 */
export function fromSegmentDto(segment: PathSegmentDto): Result<EntryName, DomainError> {
  if (typeof segment === "string") {
    if (!segment.isWellFormed()) {
      return err(
        domainError("INVALID_NAME", "A name string must be well-formed Unicode; send { bytes } instead"),
      );
    }
    return parseEntryName(segment);
  }
  const bytes = Buffer.from(segment.bytes, "base64");
  if (bytes.toString("base64") !== segment.bytes) {
    return err(domainError("INVALID_NAME", "Name bytes must be canonical base64"));
  }
  const name = entryNameFromBytes(new Uint8Array(bytes));
  if (name.ok && !hasEscapedBytes(name.value)) {
    return err(domainError("INVALID_NAME", "A valid UTF-8 name must be sent as a string"));
  }
  return name;
}
