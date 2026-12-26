import type { EntryDto, ListingPart, VfsPathDto } from "@fdash-app/contracts";
import type { EntryNameDto } from "../workspace/workspace-state.ts";
import type { Row } from "./listing-view.ts";

const KINDS: Readonly<Record<string, EntryDto["kind"]>> = {
  f: "file",
  d: "directory",
  s: "symlink",
  o: "other",
};

/** A row of a listing in parts. Its path is made when it is asked for: of a large folder few rows ever need one. */
class PartRow implements Row {
  readonly #folder: VfsPathDto;
  #path: VfsPathDto | undefined;
  readonly name: EntryNameDto;
  readonly displayName: string;
  readonly kind: EntryDto["kind"];
  readonly size: number | undefined;
  readonly mtimeMs: number;
  readonly isHidden: boolean;
  readonly childCount: number | undefined;

  constructor(folder: VfsPathDto, at: number, part: ListingPart, few: FewColumns) {
    const name = part.names[at] ?? "";
    this.#folder = folder;
    this.name = name;
    this.displayName = few.displayNames.get(at) ?? (typeof name === "string" ? name : name.bytes);
    this.kind = KINDS[part.kinds[at] ?? ""] ?? "other";
    this.size = part.sizes[at] ?? undefined;
    this.mtimeMs = part.times[at] ?? 0;
    this.isHidden = few.hidden.has(at);
    this.childCount = few.childCounts.get(at);
  }

  /** The same object each time: caches are keyed by it. */
  get path(): VfsPathDto {
    this.#path ??= { ...this.#folder, segments: [...this.#folder.segments, this.name] };
    return this.#path;
  }

  get readOnly(): boolean {
    return false;
  }
}

/** The columns that only some entries have, by the number of the entry. */
interface FewColumns {
  readonly hidden: ReadonlySet<number>;
  readonly displayNames: ReadonlyMap<number, string>;
  readonly childCounts: ReadonlyMap<number, number>;
}

/** The rows of a part of `folder`'s listing (ADR-0057); `undefined` when its columns do not have the same length. */
export function partRows(folder: VfsPathDto, part: ListingPart): readonly Row[] | undefined {
  const { length } = part.names;
  if (part.kinds.length !== length || part.sizes.length !== length || part.times.length !== length)
    return undefined;
  const few: FewColumns = {
    hidden: new Set(part.hidden),
    displayNames: new Map(part.displayNames?.map(({ at, name }) => [at, name])),
    childCounts: new Map(part.childCounts?.map(({ at, count }) => [at, count])),
  };
  return part.names.map((_name, at) => new PartRow(folder, at, part, few));
}
