import {
  type EntryName,
  entryNameFromBytes,
  type ProviderId,
  parseEntryName,
  type RootId,
  unwrap,
  VfsPath,
} from "@fdash-app/domain";
import type { Random } from "../random.ts";

/** Pieces of names at the edges of the rules: escaped bytes, separators, marks, reserved names. */
export const NAME_PIECES = [
  "a",
  "B",
  "é",
  "E\u0301",
  "ß",
  "İ",
  "Σ",
  "ς",
  "Ǆ",
  "中",
  "😀",
  "\u00a0",
  "\u0085",
  "%",
  "%2F",
  "/",
  "\\",
  ":",
  ".",
  "..",
  " ",
  "-",
  "_",
  "<",
  '"',
  "\u0001",
  "\u007f",
  "con",
  "COM1",
  "lpt\u00b2",
  "NUL.",
  ".txt",
  ".Tar.gz",
  "2",
  "10",
  "\udcff",
  "\udcc3",
  "\udce2\udc82",
];

const SMALL_NAMES = ["a", "A", "b", "é", "É", "a.zip", "A.ZIP", "x y", "100%"];
const ROOTS = ["media", "media", "backup", "ro"];
const PROVIDERS = ["acme-zip.zip", "x.y"];

/** The path as someone may write it on a root that ignores case. */
export const changeCase = (path: VfsPath): VfsPath =>
  VfsPath.inTree(
    path,
    path.segments.map((name) => name.toUpperCase() as EntryName),
  );

/** Domain values from a seeded generator. Paths come from few names, so that they meet often. */
export class DomainMaker {
  readonly random: Random;
  /** Paths that come again, in place of new ones. */
  #known: readonly VfsPath[] = [];

  constructor(random: Random) {
    this.random = random;
  }

  /** A list of up to `most` items. */
  list<T>(most: number, make: () => T): T[] {
    return Array.from({ length: this.random.below(most + 1) }, make);
  }

  maybe<T>(make: () => T, probability = 0.5): T | undefined {
    return this.random.chance(probability) ? make() : undefined;
  }

  /** `{ [key]: value }`, or nothing half of the time: an optional field is absent, not undefined. */
  option<K extends string, T>(key: K, make: () => T, probability = 0.5): { readonly [P in K]?: T } {
    return (this.random.chance(probability) ? { [key]: make() } : {}) as { readonly [P in K]?: T };
  }

  /** Any valid name. */
  name(): EntryName {
    for (;;) {
      const name = parseEntryName(this.random.text(1 + this.random.below(4), NAME_PIECES));
      if (name.ok) return name.value;
    }
  }

  smallName(): EntryName {
    return this.random.chance(0.1) ? this.name() : (this.random.pick(SMALL_NAMES) as EntryName);
  }

  names(most: number): EntryName[] {
    return this.list(most, () => this.smallName());
  }

  /** What `make` makes, with paths that are often equal, above or below one another. */
  meeting<T>(make: () => T): T {
    this.#known = [this.path(2), this.path(2)];
    const made = make();
    this.#known = [];
    return made;
  }

  /** A path in a configured root, or below an archive opened as a folder. */
  path(most = 3): VfsPath {
    if (this.#known.length > 0 && this.random.chance(0.8)) return this.#near(this.random.pick(this.#known));
    let root = VfsPath.root(this.random.pick(ROOTS) as RootId);
    while (this.random.chance(0.2) && root.mountDepth < 3) {
      const source = VfsPath.inTree(root, [...this.names(1), this.smallName()]);
      root = unwrap(VfsPath.mountRoot({ source, providerId: this.random.pick(PROVIDERS) as ProviderId }));
    }
    return VfsPath.inTree(root, this.names(most));
  }

  #near(path: VfsPath): VfsPath {
    const choice = this.random.below(6);
    if (choice === 0) return path.child(this.smallName());
    if (choice === 1) return path.parent() ?? path.mount?.source ?? path;
    if (choice === 2) return path.mount?.source ?? path;
    if (choice === 3) return changeCase(path);
    return path;
  }

  paths(most: number): VfsPath[] {
    return this.list(most, () => this.path());
  }

  /** Some bytes of a name that may cut a character in two. */
  bytes(): Uint8Array {
    const whole = new TextEncoder().encode(
      this.random.text(1 + this.random.below(3), ["a", "é", "€", "😀", "."]),
    );
    const bytes = whole.slice(this.random.below(2), whole.length - this.random.below(2));
    if (bytes.length > 0 && this.random.chance(0.3))
      bytes[this.random.below(bytes.length)] = this.random.below(256);
    return bytes;
  }

  /** A name read from disk, or none when the bytes are no name. */
  nameOfBytes() {
    return entryNameFromBytes(this.bytes());
  }
}
