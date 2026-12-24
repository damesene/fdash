/**
 * What a call needs from a disk; the system may have the one in its memory and not the other. `create`
 * makes an item, `change` renames or removes one, `write` puts data or times into an open file.
 */
export type DiskUse = "listing" | "metadata" | "read" | "create" | "change" | "write";

/** Uses that read what a folder holds, so they are judged for each folder. */
const READS: ReadonlySet<DiskUse> = new Set(["listing", "metadata", "read"]);

/**
 * A disk can be set to sleep after 5 seconds at the least (`hdparm -S 1`; a NAS usually waits minutes),
 * so one that answered within this time is still awake.
 */
const PAUSE_MS = 5_000;
/** Folders remembered; asking again costs little. */
const MAX_PLACES = 8_192;

/**
 * Tells whether a root's disk is known to be awake. Waking takes many seconds, longer than the
 * supervisor waits for a heartbeat, so a call that may wake it is not made synchronously. The system
 * answers from memory while the disk sleeps, so an answer shows only that the same kind of call in the
 * same folder is safe: what a folder holds is mostly in memory together or not at all. The names alone
 * may be there without the items, so the first listing proves nothing about these. Changes are judged for the
 * whole root: the folder itself was read by the lookup that comes before each of them.
 */
export class AwakeDisk {
  readonly #now: () => number;
  /** When each kind of call was answered last in a folder. */
  readonly #answered = new Map<string, number>();
  /** Ends with the call that may be waking the disk; everything else would wait for it too. */
  #waking: Promise<void> | undefined;

  constructor(now: () => number) {
    this.#now = now;
  }

  /** The call on its way that may be waking the disk. No other one is made meanwhile. */
  get waking(): Promise<void> | undefined {
    return this.#waking;
  }

  answers(place: Place): boolean {
    const last = this.#answered.get(place.key);
    return last !== undefined && this.#now() - last < PAUSE_MS;
  }

  /** A call answered; one that failed did too (most look for a free name). */
  answered(place: Place): void {
    const firstListing = place.use === "listing" && !this.answers(place);
    if (this.#answered.size >= MAX_PLACES && !this.#answered.has(place.key)) this.#answered.clear();
    this.#answered.set(place.key, this.#now());
    if (firstListing) this.#answered.delete(keyOf("metadata", place.folder));
  }

  /** A folder was made: it is empty, so there is nothing in it to read from the disk. */
  made(folder: string | Buffer): void {
    for (const use of ["listing", "metadata"] as const) {
      this.#answered.set(keyOf(use, textOf(folder)), this.#now());
    }
  }

  /** Makes a call that may have to wait until the disk is awake. */
  async wake<T>(place: Place, call: () => Promise<T>): Promise<T> {
    let awake: () => void = () => undefined;
    this.#waking = new Promise((resolve) => {
      awake = resolve;
    });
    try {
      return await call();
    } finally {
      this.#waking = undefined;
      this.answered(place);
      awake();
    }
  }
}

const SLASH = 0x2f;
const BACKSLASH = 0x5c;

/** Where and how a call goes: `folder` holds the item, or is the one listed; empty for a change. */
export interface Place {
  readonly use: DiskUse;
  readonly folder: string;
  readonly key: string;
}

export function placeOf(use: DiskUse, path: string | Buffer): Place {
  if (!READS.has(use)) return { use, folder: "", key: use };
  const bytes = typeof path === "string" ? Buffer.from(path) : path;
  let end = bytes.length;
  if (use !== "listing") {
    end = bytes.lastIndexOf(SLASH);
    if (process.platform === "win32") end = Math.max(end, bytes.lastIndexOf(BACKSLASH));
  }
  const folder = bytes.toString("latin1", 0, Math.max(end, 0));
  return { use, folder, key: keyOf(use, folder) };
}

function textOf(path: string | Buffer): string {
  return (typeof path === "string" ? Buffer.from(path) : path).toString("latin1");
}

function keyOf(use: DiskUse, folder: string): string {
  return `${use} ${folder}`;
}
