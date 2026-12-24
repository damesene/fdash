import { type DomainError, type Entry, ok, type Result, type VfsPath } from "@fdash-app/domain";
import type { ExecutionState } from "./execution-state.ts";

/** `unknown`: the lookup failed for another reason than that nothing is there. */
export type Found = Entry | "missing" | "unknown";

/** Lookups in one folder after which it is listed instead. */
const LOOKUPS_BEFORE_LISTING = 8;
/** Folders whose listings are kept: a source and a target, with some to spare. */
const FOLDERS_KEPT = 4;

interface Folder {
  lookups: number;
  names?: ReadonlyMap<string, Entry> | "missing";
}

/**
 * Looks up many items at one moment, before a continued job changes anything: a few by themselves,
 * more of one folder through its listing.
 */
export class FoundItems {
  readonly #state: ExecutionState;
  readonly #folders = new Map<string, Folder>();

  constructor(state: ExecutionState) {
    this.#state = state;
  }

  async entry(path: VfsPath): Promise<Found> {
    const parent = path.parent();
    if (parent === undefined || path.name === undefined) return this.#lookUp(path);
    const folder = this.#folder(parent.toString());
    folder.lookups += 1;
    if (folder.names === undefined && folder.lookups > LOOKUPS_BEFORE_LISTING) {
      const listed = await this.#state.list(parent);
      if (listed.ok) folder.names = new Map(listed.value.map((entry) => [entry.name, entry]));
      else if (isMissing(listed.error)) folder.names = "missing";
    }
    if (folder.names === "missing") return "missing";
    const listed = folder.names?.get(path.name);
    // The disk may spell a name in another way, and a listing need not tell where a link leads.
    return listed === undefined || listed.kind === "symlink" ? this.#lookUp(path) : listed;
  }

  /** The entries of a folder; none when it is gone. */
  async entries(folder: VfsPath): Promise<Result<readonly Entry[], DomainError>> {
    const listed = await this.#state.list(folder);
    return !listed.ok && isMissing(listed.error) ? ok([]) : listed;
  }

  async #lookUp(path: VfsPath): Promise<Found> {
    const found = await this.#state.stat(path);
    if (found.ok) return found.value;
    return isMissing(found.error) ? "missing" : "unknown";
  }

  #folder(key: string): Folder {
    const known = this.#folders.get(key);
    // Put last, so the one not used for the longest time is first.
    this.#folders.delete(key);
    const folder = known ?? { lookups: 0 };
    this.#folders.set(key, folder);
    for (const oldest of this.#folders.keys()) {
      if (this.#folders.size <= FOLDERS_KEPT) break;
      this.#folders.delete(oldest);
    }
    return folder;
  }
}

function isMissing({ code }: DomainError): boolean {
  return code === "NOT_FOUND" || code === "NOT_A_DIRECTORY";
}
