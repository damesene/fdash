import {
  type DomainError,
  domainError,
  type Entry,
  err,
  ok,
  type Result,
  type UserIdentity,
  type VfsPath,
} from "@fdash/domain";
import type { ByteSource } from "../ports/vfs-provider.ts";
import { type ReadDeps, readableProvider } from "./read-access.ts";

/** Inclusive start, exclusive end; both inside the file. */
export interface ContentRange {
  readonly start: number;
  readonly end: number;
}

export interface FileContent {
  /** The file itself; for a symlink, the file it points to (inside the same root). */
  readonly entry: Entry & { readonly size: number };
  /** The bytes of `range`, or of the whole file. */
  readonly data: ByteSource;
  readonly range?: ContentRange;
}

/**
 * Content of a file for download or a viewer, whole or one byte range. The range is checked
 * against the size first, so the transport can answer 416 without opening the file. A symlink is
 * followed only to a target inside its root.
 */
export class ReadContent {
  readonly #deps: ReadDeps;

  constructor(deps: ReadDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    path: VfsPath,
    range?: (size: number) => Result<ContentRange | undefined, DomainError>,
  ): Promise<Result<FileContent, DomainError>> {
    const provider = await readableProvider(this.#deps, identity, path);
    if (!provider.ok) return provider;
    let entry = await provider.value.stat(path);
    if (!entry.ok) return entry;
    const target = entry.value.symlink?.target;
    if (entry.value.kind === "symlink") {
      if (target === undefined) {
        return err(
          domainError("OUTSIDE_ROOT", "The link points outside its root", { path: path.toString() }),
        );
      }
      entry = await provider.value.stat(target);
      if (!entry.ok) return entry;
    }
    const file = entry.value;
    if (file.kind !== "file" || file.size === undefined) {
      return err(domainError("VALIDATION_ERROR", "Not a file", { path: path.toString() }));
    }
    const size = file.size;
    const wanted = range === undefined ? ok(undefined) : range(size);
    if (!wanted.ok) return wanted;
    const data = await provider.value.read(
      file.path,
      wanted.value === undefined ? undefined : { start: wanted.value.start, end: wanted.value.end },
    );
    if (!data.ok) return data;
    return ok({
      entry: { ...file, size },
      data: data.value,
      ...(wanted.value === undefined ? {} : { range: wanted.value }),
    });
  }
}
