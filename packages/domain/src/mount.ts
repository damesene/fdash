import { type DomainError, domainError } from "./errors.ts";
import { type ProviderId, parseConfiguredRootId, parseProviderId, type RootId } from "./ids.ts";
import { err, ok, type Result } from "./result.ts";
import { MAX_MOUNT_DEPTH, MOUNT_SEPARATOR, VfsPath } from "./vfs-path.ts";

/**
 * A file opened as a folder by a plugin VFS provider (an archive browsed like a directory, brief
 * 7.7). The mount is identified by its source file and its provider only, so its root id is
 * deterministic: a tab that shows `media:/a.zip//acme-zip.zip:/dir` recreates the same mount after a
 * restart (ADR-0004).
 */
export interface MountSpec {
  /** The file that is opened; may itself lie in a mounted root (archive in an archive). */
  readonly source: VfsPath;
  readonly providerId: ProviderId;
}

/** Root id of a mount. Fails for a root as source or when nesting exceeds `MAX_MOUNT_DEPTH`. */
export function mountRootId(spec: MountSpec): Result<RootId, DomainError> {
  if (spec.source.isRoot) {
    return err(domainError("VALIDATION_ERROR", "A root cannot be mounted, only a file"));
  }
  if (mountDepth(spec.source.rootId) >= MAX_MOUNT_DEPTH) {
    return err(domainError("VALIDATION_ERROR", `Mounts nest at most ${MAX_MOUNT_DEPTH} levels deep`));
  }
  return ok(`${spec.source.toString()}${MOUNT_SEPARATOR}${spec.providerId}` as RootId);
}

/** True for the id of a mounted root. */
export function isMountRootId(rootId: RootId): boolean {
  return rootId.includes(MOUNT_SEPARATOR);
}

/** The mount a root id stands for, or `undefined` for a configured root. */
export function mountSpecOf(rootId: RootId): MountSpec | undefined {
  const separator = rootId.lastIndexOf(MOUNT_SEPARATOR);
  if (separator === -1) {
    return undefined;
  }
  const source = VfsPath.parseWire(rootId.slice(0, separator));
  const providerId = parseProviderId(rootId.slice(separator + MOUNT_SEPARATOR.length));
  // A RootId is only created by the parsers, so both parts are valid; guard anyway.
  return source.ok && providerId.ok ? { source: source.value, providerId: providerId.value } : undefined;
}

/** Number of mounts a root id is nested in: 0 for a configured root. */
export function mountDepth(rootId: RootId): number {
  let depth = 0;
  for (let spec = mountSpecOf(rootId); spec !== undefined; spec = mountSpecOf(spec.source.rootId)) {
    depth += 1;
  }
  return depth;
}

/**
 * Mounts a path lies in, outermost first. Empty for a path in a configured root. The UI builds the
 * breadcrumb from it: `media / a.zip / dir` with `a.zip` leading back to the source folder.
 */
export function mountChain(path: VfsPath): readonly MountSpec[] {
  const chain: MountSpec[] = [];
  for (let spec = mountSpecOf(path.rootId); spec !== undefined; spec = mountSpecOf(spec.source.rootId)) {
    chain.unshift(spec);
  }
  return chain;
}

/** The configured root a path ultimately lives in (the root holding the outermost archive). */
export function configuredRootOf(path: VfsPath): RootId {
  const outermost = mountChain(path)[0];
  return outermost === undefined ? path.rootId : outermost.source.rootId;
}

/**
 * The path, its ancestors, and for a path in a mount also the source file and its ancestors, up to
 * the configured root. Whatever removes or replaces one of these makes the path unreachable.
 */
export function pathLineage(path: VfsPath): readonly VfsPath[] {
  const lineage: VfsPath[] = [];
  let current: VfsPath | undefined = path;
  while (current !== undefined) {
    lineage.push(current);
    const parent: VfsPath | undefined = current.parent();
    current = parent ?? mountSpecOf(current.rootId)?.source;
  }
  return lineage;
}

/** Parses either form of root id (configured or mounted). */
export function parseRootId(value: string): Result<RootId, DomainError> {
  if (!value.includes(MOUNT_SEPARATOR)) {
    return parseConfiguredRootId(value);
  }
  const path = VfsPath.parseWire(`${value}:/`);
  return path.ok ? ok(path.value.rootId) : path;
}
