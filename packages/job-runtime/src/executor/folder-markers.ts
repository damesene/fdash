import type { VfsProvider } from "@fdash-app/application";
import {
  type DomainError,
  type Entry,
  type EntryName,
  err,
  ok,
  type RecordedOutcome,
  type Result,
  type StepRef,
  safeName,
  stepRef,
  type VfsPath,
} from "@fdash-app/domain";

/** What the markers need from the execution: lookups, providers and names for temporary files. */
export interface FolderMarkersHost {
  provider(path: VfsPath): Result<VfsProvider, DomainError>;
  stat(path: VfsPath): Promise<Result<Entry, DomainError>>;
  list(path: VfsPath): Promise<Result<readonly Entry[], DomainError>>;
  recorded(ref: StepRef): RecordedOutcome | undefined;
  checkCancelled(): Result<void, DomainError>;
  temporaryIn(ref: StepRef, folder: VfsPath, name?: EntryName): VfsPath;
}

/** The folder an operation writes into. */
export interface MarkedTarget {
  readonly operationIndex: number;
  readonly folder: VfsPath;
  /**
   * The source folder that is merged into `folder`, when that exists: where `folder` refuses the
   * marker, the folders both have are tried. Without it a refusal is an error.
   */
  readonly mergedFrom?: VfsPath;
}

/** An empty temporary file of the job in the folders one operation writes to. */
export interface FolderMarker {
  /** Whether the source folder at `relative` below the operation's source is written into. */
  isIn(folder: VfsPath, relative: readonly EntryName[]): Promise<Result<boolean, DomainError>>;
  /** Why no folder took the marker: then nothing can be written, and nothing is known either. */
  refusal(): DomainError | undefined;
  /** Safe to call more than once. */
  remove(): Promise<void>;
}

/**
 * Marks the folder an operation writes into, so a walk of the source notices when it meets that
 * folder under another path (see `FolderViews`). A folder the job may not write itself takes no
 * marker and gets no new items either, but folders below it may: there the first ones that accept a
 * marker are marked, which covers every place the merge can write to.
 */
export class FolderMarkers {
  readonly #host: FolderMarkersHost;
  /** At most one stands at a time: a scan removes its own before the contents go. */
  #standing: Standing | undefined;

  constructor(host: FolderMarkersHost) {
    this.#host = host;
  }

  async mark(target: MarkedTarget): Promise<Result<FolderMarker, DomainError>> {
    const made = await this.#place(target);
    if (!made.ok) return made;
    const standing = () => (this.#standing?.target === target ? this.#standing : undefined);
    return ok({
      isIn: async (dir, relative) => {
        if (dir.mount !== undefined) return ok(false);
        for (const [depth, name] of standing()?.names ?? []) {
          // A marked folder found nearer to the source than it lies below the target is the source
          // merged into a folder above it, which ends. Found deeper, the target is in the source.
          if (relative.length < depth) continue;
          const held = await holds(this.#host, dir, name);
          if (!held.ok || held.value) return held;
        }
        return ok(false);
      },
      refusal: () => {
        const now = standing();
        return now?.paths.length === 0 ? now.refused : undefined;
      },
      remove: async () => {
        if (standing() !== undefined) await this.#withdraw();
      },
    });
  }

  /**
   * Whether `name` is that of the marker, which is not an item of the source: it stands there when a
   * folder is merged into the one above it.
   */
  isMarker(name: EntryName): boolean {
    return [...(this.#standing?.names.values() ?? [])].includes(name);
  }

  /**
   * Runs `wait`, which may take days, with no marker in the user's folders. It comes back under a new
   * name, because lookups of the old one may be remembered as missing.
   */
  async without<T>(wait: () => Promise<Result<T, DomainError>>): Promise<Result<T, DomainError>> {
    const target = this.#standing?.target;
    await this.#withdraw();
    const waited = await wait();
    if (target === undefined || !waited.ok) return waited;
    const back = await this.#place(target);
    return back.ok ? waited : back;
  }

  async #place(target: MarkedTarget): Promise<Result<void, DomainError>> {
    const standing: Standing = { target, names: new Map(), paths: [], refused: undefined };
    this.#standing = standing;
    const placed = await this.#placeFrom(standing);
    if (!placed.ok) await this.#withdraw();
    return placed;
  }

  async #placeFrom(standing: Standing): Promise<Result<void, DomainError>> {
    const { folder, mergedFrom } = standing.target;
    const spots: Spot[] = [{ folder, source: mergedFrom, relative: [] }];
    // Grows while it is walked, by the folders below each one that refuses.
    for (const spot of spots) {
      const cancelled = this.#host.checkCancelled();
      if (!cancelled.ok) return cancelled;
      const made = await this.#put(standing, spot);
      if (made.ok) continue;
      if (spot.source === undefined || !isUnwritable(made.error)) return made;
      standing.refused ??= made.error;
      const below = await this.#below(standing.target, spot, spot.source);
      if (!below.ok) return below;
      for (const next of below.value) spots.push(next);
    }
    return ok();
  }

  async #put(standing: Standing, { folder, relative }: Spot): Promise<Result<void, DomainError>> {
    const ref = stepRef(standing.target.operationIndex, relative);
    // One name for all folders of one depth, so a folder of the source costs one lookup.
    const path = this.#host.temporaryIn(ref, folder, standing.names.get(relative.length));
    const provider = this.#host.provider(path);
    if (!provider.ok) return provider;
    // One of the same name may survive from a killed earlier attempt.
    await provider.value.remove(path, { recursive: false });
    const made = await provider.value.write(path, nothing(), { overwrite: false });
    if (!made.ok) return made;
    if (path.name !== undefined) standing.names.set(relative.length, path.name);
    standing.paths.push(path);
    return ok();
  }

  /** The folders `source` and the target folder of `spot` both have. */
  async #below(
    { operationIndex }: MarkedTarget,
    spot: Spot,
    source: VfsPath,
  ): Promise<Result<readonly Spot[], DomainError>> {
    const listed = await this.#host.list(source);
    // What cannot be listed cannot be merged; the walk of the source reports it if it gets there.
    if (!listed.ok) return isOutOfReach(listed.error) ? ok([]) : listed;
    const provider = this.#host.provider(spot.folder);
    if (!provider.ok) return provider;
    const { nameRules } = provider.value.capabilities();
    const below: Spot[] = [];
    for (const child of listed.value) {
      if (child.kind !== "directory") continue;
      const relative = [...spot.relative, child.name];
      const recorded = this.#host.recorded(stepRef(operationIndex, relative));
      if (recorded?.status === "done" || recorded?.status === "skipped") continue;
      // The user may still be asked about a name the target refuses: this is the one it would get.
      const name = nameRules === undefined ? child.name : safeName(child.name, nameRules);
      const folder = recorded?.target ?? spot.folder.child(name);
      const existing = await this.#host.stat(folder);
      if (!existing.ok && !isOutOfReach(existing.error)) return existing;
      if (existing.ok && existing.value.kind === "directory") {
        below.push({ folder, source: child.path, relative });
      }
    }
    return ok(below);
  }

  async #withdraw(): Promise<void> {
    const paths = this.#standing?.paths ?? [];
    this.#standing = undefined;
    for (const path of paths) {
      const provider = this.#host.provider(path);
      if (provider.ok) await provider.value.remove(path, { recursive: false });
    }
  }
}

/** A marker as it stands now. */
interface Standing {
  readonly target: MarkedTarget;
  /** Its name by the depth of the marked folder below the target. */
  readonly names: Map<number, EntryName>;
  readonly paths: VfsPath[];
  /** Why the target folder itself has none. */
  refused: DomainError | undefined;
}

/** A target folder to mark and the source folder that goes into it. */
interface Spot {
  readonly folder: VfsPath;
  readonly source: VfsPath | undefined;
  readonly relative: readonly EntryName[];
}

/** Whether `folder` has an item `name`, looked up by name: a cached listing may be older. */
export async function holds(
  host: Pick<FolderMarkersHost, "stat">,
  folder: VfsPath,
  name: EntryName,
): Promise<Result<boolean, DomainError>> {
  const entry = await host.stat(folder.child(name));
  if (entry.ok) return ok(true);
  return entry.error.code === "NOT_FOUND" ? ok(false) : err(entry.error);
}

/** The folder takes no new item; one below it, maybe another mount, still may. */
function isUnwritable({ code }: DomainError): boolean {
  return code === "PERMISSION_DENIED" || code === "ROOT_READ_ONLY";
}

function isOutOfReach({ code }: DomainError): boolean {
  return code === "NOT_FOUND" || code === "NOT_A_DIRECTORY" || code === "PERMISSION_DENIED";
}

async function* nothing(): AsyncGenerator<Uint8Array> {
  // An empty file.
}
