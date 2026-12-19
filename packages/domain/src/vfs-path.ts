import { type EntryName, parseEntryName } from "./entry-name.ts";
import { type DomainError, domainError } from "./errors.ts";
import { parseRootId, type RootId } from "./ids.ts";
import { err, ok, type Result } from "./result.ts";

/**
 * A location inside a root: a root id plus name segments, always relative to the root.
 *
 * The domain never sees OS paths; only VFS adapters translate a `VfsPath` into one. Wire format:
 * `rootId:/a/b/c`; the root itself is `rootId:/`. Instances are immutable and can only be created
 * through the static factories, which reject empty segments, `.`, `..`, NUL and separators.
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

  /** Parses the wire format `rootId:/a/b`. */
  static parseWire(text: string): Result<VfsPath, DomainError> {
    const colon = text.indexOf(":");
    if (colon <= 0) {
      return err(domainError("VALIDATION_ERROR", "Path must look like 'rootId:/path'", { path: text }));
    }
    const rootId = parseRootId(text.slice(0, colon));
    if (!rootId.ok) {
      return rootId;
    }
    return VfsPath.parse(rootId.value, text.slice(colon + 1));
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
