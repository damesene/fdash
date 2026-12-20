import type { Brand } from "./brand.ts";
import { type EntryName, entryNameFromBytes, entryNameToBytes } from "./entry-name.ts";
import { type DomainError, domainError } from "./errors.ts";
import { type ProviderId, parseProviderId, parseRootId, type RootId } from "./ids.ts";
import { err, ok, type Result } from "./result.ts";

/**
 * A file opened as a folder by a plugin VFS provider (an archive browsed like a directory). The
 * mount is identified by its source file and its provider only, so a tab that shows a path inside
 * it recreates the same mount after a restart (ADR-0004).
 */
export interface MountSpec {
  /** The file that is opened; may itself lie in a mount (archive in an archive). */
  readonly source: VfsPath;
  readonly providerId: ProviderId;
}

/**
 * Identity of the tree a path lives in: the configured root id for a configured root, a canonical
 * text for a mount (`/media/a.zip//acme-zip.zip`). Use it as a map key (providers, capabilities,
 * mount lifetimes); never parse it.
 */
export type RootKey = Brand<string, "RootKey">;

/** Archives inside archives are allowed, but not without limit. */
export const MAX_MOUNT_DEPTH = 8;

const MOUNT_SEPARATOR = "//";

/**
 * A location: the configured root that holds the data, the mount when the location is inside an
 * opened archive, and name segments relative to that (root or mount) directory. ADR-0004.
 *
 * - Wire and storage use the structured form `{ rootId, mount?, segments[] }` (mapped at the
 *   boundaries). `rootId` is always the configured root, also for a path inside a mount, so access
 *   rules per root apply to archives too.
 * - The text form (`toString`, `parseText`) is for display and URLs only, Unix-like with the root id
 *   as the first segment: `/media` (a root), `/media/Movies/Alien (1979)`, inside a mount
 *   `/media/a.zip//acme-zip.zip:/dir/file`. In names, `%`, `/`, `:`, control characters and
 *   escaped bytes are percent-encoded, so the text is unambiguous for any name and each path has
 *   exactly one text. Root ids cannot contain `/`, `%` or `:` (`parseRootId`). The roots overview
 *   is not a path; clients show it as `/`.
 * - The domain never sees OS paths. Instances are immutable and created only through the factories.
 */
export class VfsPath {
  readonly rootId: RootId;
  readonly mount: MountSpec | undefined;
  readonly segments: readonly EntryName[];

  private constructor(rootId: RootId, mount: MountSpec | undefined, segments: readonly EntryName[]) {
    this.rootId = rootId;
    this.mount = mount;
    this.segments = Object.freeze([...segments]);
    Object.freeze(this);
  }

  /** The root directory of a configured root. */
  static root(rootId: RootId): VfsPath {
    return new VfsPath(rootId, undefined, []);
  }

  /** A path in a configured root. */
  static fromSegments(rootId: RootId, segments: readonly EntryName[]): VfsPath {
    return new VfsPath(rootId, undefined, segments);
  }

  /**
   * The root directory of a mount. Fails when the source is a root directory or nesting would
   * exceed {@link MAX_MOUNT_DEPTH}.
   */
  static mountRoot(spec: MountSpec): Result<VfsPath, DomainError> {
    if (spec.source.isRoot) {
      return err(domainError("VALIDATION_ERROR", "A root cannot be mounted, only a file"));
    }
    if (spec.source.mountDepth >= MAX_MOUNT_DEPTH) {
      return err(domainError("VALIDATION_ERROR", `Mounts nest at most ${MAX_MOUNT_DEPTH} levels deep`));
    }
    return ok(new VfsPath(spec.source.rootId, spec, []));
  }

  /**
   * Parses a path relative to a configured root (`/Movies/a`, the text form without the root id).
   * Must start with `/`; `/` alone is the root. Empty segments, `.` and `..` are rejected rather
   * than normalised.
   */
  static parse(rootId: RootId, text: string): Result<VfsPath, DomainError> {
    return VfsPath.root(rootId).resolveText(text);
  }

  /** Parses the full text form, mounts included (`/media/a.zip//acme-zip.zip:/x`). */
  static parseText(text: string): Result<VfsPath, DomainError> {
    return parseTextAtDepth(text, 0);
  }

  /** The root directory of the tree this path is in (a configured root or a mount). */
  get rootPath(): VfsPath {
    return this.isRoot ? this : new VfsPath(this.rootId, this.mount, []);
  }

  /** Parses `/a/b` (canonical text form) relative to this path's root. */
  resolveText(text: string): Result<VfsPath, DomainError> {
    if (!text.startsWith("/")) {
      return err(domainError("VALIDATION_ERROR", "Path must start with '/'", { path: text }));
    }
    if (text === "/") {
      return ok(this.rootPath);
    }
    const segments: EntryName[] = [];
    for (const raw of text.slice(1).split("/")) {
      const name = decodeSegment(raw);
      if (!name.ok) {
        return err(domainError("INVALID_NAME", name.error.message, { path: text }));
      }
      segments.push(name.value);
    }
    return ok(new VfsPath(this.rootId, this.mount, segments));
  }

  /** Same tree as `root`, with the given segments. */
  static inTree(root: VfsPath, segments: readonly EntryName[]): VfsPath {
    return new VfsPath(root.rootId, root.mount, segments);
  }

  get rootKey(): RootKey {
    if (this.mount === undefined) {
      return this.rootId as string as RootKey;
    }
    return `${this.mount.source.toString()}${MOUNT_SEPARATOR}${this.mount.providerId}` as RootKey;
  }

  /** Number of mounts this path is nested in: 0 in a configured root. */
  get mountDepth(): number {
    return this.mount === undefined ? 0 : this.mount.source.mountDepth + 1;
  }

  get isRoot(): boolean {
    return this.segments.length === 0;
  }

  /** Last segment, or `undefined` for a root. */
  get name(): EntryName | undefined {
    return this.segments.at(-1);
  }

  /** Parent directory, or `undefined` for a root (of a configured root or of a mount). */
  parent(): VfsPath | undefined {
    return this.isRoot ? undefined : new VfsPath(this.rootId, this.mount, this.segments.slice(0, -1));
  }

  child(name: EntryName): VfsPath {
    return new VfsPath(this.rootId, this.mount, [...this.segments, name]);
  }

  /** Same tree and identical segments (exact comparison). */
  equals(other: VfsPath): boolean {
    return this.contains(other) && this.segments.length === other.segments.length;
  }

  /** True when `other` is this path or lies below it in the same tree (exact; see `pathContains`). */
  contains(other: VfsPath): boolean {
    return (
      this.rootKey === other.rootKey &&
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

  /** `/a/b` with escaped names, relative to the root or mount directory (`/` for that directory). */
  get pathText(): string {
    return `/${this.segments.map(encodeSegment).join("/")}`;
  }

  /** Text form for display and URLs: `/media/a/b`, in a mount `/media/a.zip//acme-zip.zip:/x`. */
  toString(): string {
    if (this.mount === undefined) {
      return `/${this.rootId}${this.segments.map((segment) => `/${encodeSegment(segment)}`).join("")}`;
    }
    return `${this.rootKey}:${this.pathText}`;
  }
}

/**
 * Percent-encodes what would make the text form ambiguous or unreadable: `%`, `/`, `:`, control
 * characters, and escaped bytes (as the raw byte). Other Unicode stays literal.
 */
export function encodeSegment(name: EntryName): string {
  let text = "";
  for (const char of name) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0xdc80 && code <= 0xdcff) {
      text += percent(code - 0xdc00);
    } else if (char === "%" || char === "/" || char === ":" || code < 0x20 || code === 0x7f) {
      text += percent(code);
    } else {
      text += char;
    }
  }
  return text;
}

function percent(byte: number): string {
  return `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
}

/**
 * Inverse of {@link encodeSegment}. Only the canonical spelling is accepted (C-29): exactly what
 * `encodeSegment` produces, so `a%3Ab` but not `a:b`, `%3a`, `%41` or `%C3%A9` for `é`. One name
 * has one text, which keeps URLs, cache keys and comparisons unambiguous.
 */
export function decodeSegment(text: string): Result<EntryName, DomainError> {
  if (!text.isWellFormed()) {
    return err(domainError("INVALID_NAME", "Text form must be well-formed Unicode"));
  }
  const bytes: number[] = [];
  for (let index = 0; index < text.length; ) {
    if (text[index] === "%") {
      const hex = text.slice(index + 1, index + 3);
      if (!/^[0-9A-Fa-f]{2}$/.test(hex)) {
        return err(domainError("INVALID_NAME", "Invalid percent escape"));
      }
      bytes.push(Number.parseInt(hex, 16));
      index += 3;
      continue;
    }
    const code = text.codePointAt(index) ?? 0;
    const char = String.fromCodePoint(code);
    bytes.push(...entryNameToBytes(char as EntryName));
    index += char.length;
  }
  const name = entryNameFromBytes(Uint8Array.from(bytes));
  if (name.ok && encodeSegment(name.value) !== text) {
    return err(
      domainError("INVALID_NAME", "Name is not in canonical text form", {
        expected: encodeSegment(name.value),
      }),
    );
  }
  return name;
}

function parseTextAtDepth(text: string, depth: number): Result<VfsPath, DomainError> {
  const separator = text.lastIndexOf(MOUNT_SEPARATOR);
  if (separator === -1) {
    return parseRootText(text);
  }
  if (depth >= MAX_MOUNT_DEPTH) {
    return err(domainError("VALIDATION_ERROR", `Mounts nest at most ${MAX_MOUNT_DEPTH} levels deep`));
  }
  const colon = text.indexOf(":", separator + MOUNT_SEPARATOR.length);
  if (colon === -1) {
    return err(domainError("VALIDATION_ERROR", "Mounted path must look like 'source//provider:/path'"));
  }
  const source = parseTextAtDepth(text.slice(0, separator), depth + 1);
  if (!source.ok) {
    return source;
  }
  const providerId = parseProviderId(text.slice(separator + MOUNT_SEPARATOR.length, colon));
  if (!providerId.ok) {
    return providerId;
  }
  const root = VfsPath.mountRoot({ source: source.value, providerId: providerId.value });
  return root.ok ? root.value.resolveText(text.slice(colon + 1)) : root;
}

/** `/rootId` or `/rootId/a/b` (no trailing `/`, so a root has one text). */
function parseRootText(text: string): Result<VfsPath, DomainError> {
  if (!text.startsWith("/") || text === "/") {
    return err(domainError("VALIDATION_ERROR", "Path must look like '/rootId/path'", { path: text }));
  }
  const slash = text.indexOf("/", 1);
  const rootId = parseRootId(slash === -1 ? text.slice(1) : text.slice(1, slash));
  if (!rootId.ok) {
    return rootId;
  }
  if (slash === -1) {
    return ok(VfsPath.root(rootId.value));
  }
  const rest = text.slice(slash);
  if (rest === "/") {
    return err(domainError("INVALID_NAME", "Path must not end with '/'", { path: text }));
  }
  return VfsPath.parse(rootId.value, rest);
}
