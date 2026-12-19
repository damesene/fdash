import { type EntryName, parseEntryName } from "./entry-name.ts";
import { type DomainError, domainError } from "./errors.ts";
import { parseConfiguredRootId, parseProviderId, type RootId } from "./ids.ts";
import { err, ok, type Result } from "./result.ts";

/**
 * A location inside a root: a root id plus name segments, always relative to the root.
 *
 * The domain never sees OS paths; only VFS adapters translate a `VfsPath` into one. Wire format:
 * `rootId:/a/b/c`; the root itself is `rootId:/`. Instances are immutable and can only be created
 * through the static factories, which reject empty segments, `.`, `..`, NUL and separators.
 *
 * A path inside a mounted root (an archive opened as a folder) has a mounted root id, so its wire
 * format nests: `media:/a.zip//acme-zip.zip:/dir/file`, and an archive inside it
 * `media:/a.zip//acme-zip.zip:/b.tar//acme-tar.tar:/x`. `//` cannot occur inside a path (empty
 * segments are invalid), so the format is unambiguous. Helpers live in `mount.ts` (ADR-0004).
 */
export class VfsPath {
  readonly rootId: RootId;
  readonly segments: readonly EntryName[];

  private constructor(rootId: RootId, segments: readonly EntryName[]) {
    this.rootId = rootId;
    this.segments = Object.freeze([...segments]);
    Object.freeze(this);
  }

  /** The root directory itself. */
  static root(rootId: RootId): VfsPath {
    return new VfsPath(rootId, []);
  }

  static fromSegments(rootId: RootId, segments: readonly EntryName[]): VfsPath {
    return new VfsPath(rootId, segments);
  }

  /**
   * Parses the part after `rootId:`. The text must start with `/`; `/` alone is the root. Empty
   * segments (`//`, trailing `/`), `.` and `..` are rejected rather than normalised.
   */
  static parse(rootId: RootId, text: string): Result<VfsPath, DomainError> {
    if (!text.startsWith("/")) {
      return err(domainError("VALIDATION_ERROR", "Path must start with '/'", { path: text }));
    }
    if (text === "/") {
      return ok(VfsPath.root(rootId));
    }
    const segments: EntryName[] = [];
    for (const raw of text.slice(1).split("/")) {
      const name = parseEntryName(raw);
      if (!name.ok) {
        return err(domainError("INVALID_NAME", name.error.message, { path: text, segment: raw }));
      }
      segments.push(name.value);
    }
    return ok(new VfsPath(rootId, segments));
  }

  /** Parses the wire format `rootId:/a/b`, including paths in mounted roots (`source//provider:/a`). */
  static parseWire(text: string): Result<VfsPath, DomainError> {
    return parseWireAtDepth(text, 0);
  }

  get isRoot(): boolean {
    return this.segments.length === 0;
  }

  /** Last segment, or `undefined` for the root. */
  get name(): EntryName | undefined {
    return this.segments.at(-1);
  }

  /** Parent directory, or `undefined` for the root. */
  parent(): VfsPath | undefined {
    return this.isRoot ? undefined : new VfsPath(this.rootId, this.segments.slice(0, -1));
  }

  child(name: EntryName): VfsPath {
    return new VfsPath(this.rootId, [...this.segments, name]);
  }

  /** Same root and identical segments (exact, case-sensitive comparison). */
  equals(other: VfsPath): boolean {
    return (
      this.rootId === other.rootId &&
      this.segments.length === other.segments.length &&
      this.segments.every((segment, index) => segment === other.segments[index])
    );
  }

  /** True when `other` is this path or lies below it (exact comparison; see `pathContains`). */
  contains(other: VfsPath): boolean {
    return (
      this.rootId === other.rootId &&
      this.segments.length <= other.segments.length &&
      this.segments.every((segment, index) => segment === other.segments[index])
    );
  }

  /** True when `other` lies strictly below this path. */
  isAncestorOf(other: VfsPath): boolean {
    return this.contains(other) && this.segments.length < other.segments.length;
  }

  /** Segments of `descendant` below this path, or `undefined` when it is not contained. */
  relativeSegments(descendant: VfsPath): readonly EntryName[] | undefined {
    return this.contains(descendant) ? descendant.segments.slice(this.segments.length) : undefined;
  }

  /** `/a/b` (the part after `rootId:`). */
  get pathText(): string {
    return `/${this.segments.join("/")}`;
  }

  /** Wire format `rootId:/a/b`. */
  toString(): string {
    return `${this.rootId}:${this.pathText}`;
  }
}

/** Archives inside archives are allowed, but not without limit. */
export const MAX_MOUNT_DEPTH = 8;

export const MOUNT_SEPARATOR = "//";

function parseWireAtDepth(text: string, depth: number): Result<VfsPath, DomainError> {
  const separator = text.lastIndexOf(MOUNT_SEPARATOR);
  if (separator === -1) {
    const colon = text.indexOf(":");
    if (colon <= 0) {
      return err(domainError("VALIDATION_ERROR", "Path must look like 'rootId:/path'", { path: text }));
    }
    const rootId = parseConfiguredRootId(text.slice(0, colon));
    return rootId.ok ? VfsPath.parse(rootId.value, text.slice(colon + 1)) : rootId;
  }
  if (depth >= MAX_MOUNT_DEPTH) {
    return err(
      domainError("VALIDATION_ERROR", `Mounts nest at most ${MAX_MOUNT_DEPTH} levels deep`, { path: text }),
    );
  }
  const colon = text.indexOf(":", separator + MOUNT_SEPARATOR.length);
  if (colon === -1) {
    return err(
      domainError("VALIDATION_ERROR", "Mounted path must look like 'source//provider:/path'", { path: text }),
    );
  }
  const source = parseWireAtDepth(text.slice(0, separator), depth + 1);
  if (!source.ok) {
    return source;
  }
  if (source.value.isRoot) {
    return err(domainError("VALIDATION_ERROR", "A root cannot be mounted, only a file", { path: text }));
  }
  const provider = parseProviderId(text.slice(separator + MOUNT_SEPARATOR.length, colon));
  if (!provider.ok) {
    return provider;
  }
  // The only place besides mount.ts that builds a mounted root id; both use the same format.
  const rootId = `${source.value.toString()}${MOUNT_SEPARATOR}${provider.value}` as RootId;
  return VfsPath.parse(rootId, text.slice(colon + 1));
}
