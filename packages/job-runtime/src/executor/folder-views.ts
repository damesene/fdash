import { type DomainError, type Entry, err, ok, type Result, type VfsPath } from "@fdash-app/domain";
import { ontoItself } from "./conflict-resolver.ts";
import { holds } from "./folder-markers.ts";

/** Where a step puts its item: the name asked for and, after conflicts, the one it gets. */
export interface PlacedTarget {
  readonly to: VfsPath;
  readonly asked: VfsPath;
  readonly overwrite: boolean;
}

/** What the check needs from the execution. */
export interface FolderViewsHost {
  stat(path: VfsPath): Promise<Result<Entry, DomainError>>;
  list(path: VfsPath): Promise<Result<readonly Entry[], DomainError>>;
}

/**
 * Tells whether two paths lead to one folder without trusting file numbers: an overlay or pooled
 * mount and its member folder, or one share mounted twice, give one item different numbers, and some
 * filesystems give none. A temporary file made in one folder and found in the other proves that they
 * are one. Its name was never used before, so no cached lookup or listing can hide it; it is looked
 * up by name, because a cached listing may be older. For whole folders see `FolderMarkers`.
 */
export class FolderViews {
  readonly #host: FolderViewsHost;
  /** Answers for pairs of folders, so many files between two folders cost one lookup. */
  readonly #pairs = new Map<string, boolean>();

  constructor(host: FolderViewsHost) {
    this.#host = host;
  }

  /**
   * Refuses to put `source` onto itself (`CYCLE`). Call it when the temporary file `partial` stands
   * beside the target and before it is renamed over the target.
   */
  async refuseOntoItself(
    source: VfsPath,
    { to, asked, overwrite }: PlacedTarget,
    partial: VfsPath,
  ): Promise<Result<void, DomainError>> {
    const folder = source.parent();
    // Nothing is written into a mounted archive, so its items are never the target.
    if (folder === undefined || partial.name === undefined || source.mount !== undefined) return ok();
    const pair = `${folder.toString()}\n${partial.parent()?.toString() ?? ""}`;
    let one = this.#pairs.get(pair);
    // A pooled mount may put every file on another disk, so an answer holds only for new names.
    if (one !== true && (one === undefined || overwrite)) {
      const found = await holds(this.#host, folder, partial.name);
      if (!found.ok) return found;
      one = found.value;
      this.#pairs.set(pair, one);
    }
    if (!one) return ok();
    if (source.name === asked.name || source.name === to.name) return err(ontoItself(source, to));
    return this.#refuseOtherCase(folder, source, to);
  }

  /** In one folder: another name that is there but not listed is the source under another case. */
  async #refuseOtherCase(folder: VfsPath, source: VfsPath, to: VfsPath): Promise<Result<void, DomainError>> {
    if (to.name === undefined) return ok();
    const there = await holds(this.#host, folder, to.name);
    if (!there.ok) return there;
    if (!there.value) return ok();
    const listed = await this.#host.list(folder);
    if (!listed.ok) return listed;
    return listed.value.some((entry) => entry.name === to.name) ? ok() : err(ontoItself(source, to));
  }
}
