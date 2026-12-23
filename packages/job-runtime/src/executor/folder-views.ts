import type { VfsProvider } from "@fdash-app/application";
import {
  type DomainError,
  type Entry,
  type EntryName,
  err,
  ok,
  type Result,
  type StepRef,
  type VfsPath,
} from "@fdash-app/domain";
import { ontoItself } from "./conflict-resolver.ts";

/** Where a step puts its item: the name asked for and, after conflicts, the one it gets. */
export interface PlacedTarget {
  readonly to: VfsPath;
  readonly asked: VfsPath;
  readonly overwrite: boolean;
}

/** What the check needs from the execution: lookups, providers and names for temporary files. */
export interface FolderViewsHost {
  provider(path: VfsPath): Result<VfsProvider, DomainError>;
  stat(path: VfsPath): Promise<Result<Entry, DomainError>>;
  list(path: VfsPath): Promise<Result<readonly Entry[], DomainError>>;
  temporaryIn(ref: StepRef, folder: VfsPath): VfsPath;
}

/**
 * Tells whether two paths lead to one folder without trusting file numbers: an overlay or pooled
 * mount and its member folder, or one share mounted twice, give one item different numbers, and some
 * filesystems give none. A temporary file made in one folder and found in the other proves that they
 * are one. Its name was never used before, so no cached lookup or listing can hide it; it is looked
 * up by name, because a cached listing may be older.
 */
export class FolderViews {
  readonly #host: FolderViewsHost;
  /** Answers for pairs of folders, so many files between two folders cost one lookup. */
  readonly #pairs = new Map<string, boolean>();
  /** At most one stands at a time: a scan removes its own before the contents go. */
  #marker: { readonly place: MarkerPlace; readonly path: VfsPath } | undefined;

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
      const found = await this.#holds(folder, partial.name);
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
    const there = await this.#holds(folder, to.name);
    if (!there.ok) return there;
    if (!there.value) return ok();
    const listed = await this.#host.list(folder);
    if (!listed.ok) return listed;
    return listed.value.some((entry) => entry.name === to.name) ? ok() : err(ontoItself(source, to));
  }

  /** Puts a marker into `folder`, to be found when a walk of the source meets that folder. */
  async mark(ref: StepRef, folder: VfsPath): Promise<Result<FolderMarker, DomainError>> {
    const place = { ref, folder };
    const made = await this.#place(place);
    if (!made.ok) return made;
    return ok({
      isIn: async (dir) => {
        const name = this.#marker?.path.name;
        return dir.mount !== undefined || name === undefined ? ok(false) : this.#holds(dir, name);
      },
      remove: async () => {
        if (this.#marker?.place === place) await this.#withdraw();
      },
    });
  }

  /**
   * Runs `wait`, which may take days, with no marker in the user's folder. It comes back under a new
   * name, because lookups of the old one may be remembered as missing.
   */
  async withoutMarker<T>(wait: () => Promise<Result<T, DomainError>>): Promise<Result<T, DomainError>> {
    const place = this.#marker?.place;
    await this.#withdraw();
    const waited = await wait();
    if (place === undefined || !waited.ok) return waited;
    const back = await this.#place(place);
    return back.ok ? waited : back;
  }

  async #place(place: MarkerPlace): Promise<Result<void, DomainError>> {
    const path = this.#host.temporaryIn(place.ref, place.folder);
    const provider = this.#host.provider(path);
    if (!provider.ok) return provider;
    // One of the same name may survive from a killed earlier attempt.
    await provider.value.remove(path, { recursive: false });
    const made = await provider.value.write(path, nothing(), { overwrite: false });
    if (made.ok) this.#marker = { place, path };
    return made;
  }

  async #withdraw(): Promise<void> {
    const path = this.#marker?.path;
    this.#marker = undefined;
    const provider = path === undefined ? undefined : this.#host.provider(path);
    if (path !== undefined && provider?.ok === true) await provider.value.remove(path, { recursive: false });
  }

  async #holds(folder: VfsPath, name: EntryName): Promise<Result<boolean, DomainError>> {
    const entry = await this.#host.stat(folder.child(name));
    if (entry.ok) return ok(true);
    return entry.error.code === "NOT_FOUND" ? ok(false) : entry;
  }
}

interface MarkerPlace {
  readonly ref: StepRef;
  readonly folder: VfsPath;
}

/** An empty temporary file of the job in a folder it writes to. */
export interface FolderMarker {
  /** Whether `folder` is the marked one, whatever its path. */
  isIn(folder: VfsPath): Promise<Result<boolean, DomainError>>;
  /** Safe to call more than once. */
  remove(): Promise<void>;
}

async function* nothing(): AsyncGenerator<Uint8Array> {
  // An empty file.
}
