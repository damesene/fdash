/**
 * The images of the folder an image is in, for Next and Previous (pure). The page lists the folder
 * through fdash (`listDirectory`); this picks the files the viewer shows, in name order (numbers
 * by value, so `img2` comes before `img10`), keeping the shown file even when it is hidden.
 */

/** File name endings the viewer shows (the manifest's `extensions`). */
const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".gif", ".webp", ".avif", ".bmp", ".svg", ".ico"];

/** What the viewer needs of a listed entry; the listing's entries have these fields. */
export interface ListedEntry<P> {
  readonly path: P;
  readonly displayName: string;
  readonly kind: string;
  readonly isHidden: boolean;
  /** Bytes, when the listing knows them. */
  readonly size?: number | undefined;
}

export function isImageName(name: string): boolean {
  const lower = name.toLowerCase();
  return IMAGE_EXTENSIONS.some((extension) => lower.length > extension.length && lower.endsWith(extension));
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The images among the entries in name order; `isCurrent` names the one shown now. */
export function imageSiblings<P>(
  entries: readonly ListedEntry<P>[],
  isCurrent: (entry: ListedEntry<P>) => boolean,
): ListedEntry<P>[] {
  return entries
    .filter((entry) => entry.kind === "file" && isImageName(entry.displayName))
    .filter((entry) => !entry.isHidden || isCurrent(entry))
    .sort((a, b) => collator.compare(a.displayName, b.displayName));
}

/** The index after a step, staying at the ends (no wrap: the end of the folder is felt). */
export function stepIndex(index: number, count: number, step: -1 | 1 | "first" | "last"): number {
  if (count === 0) return -1;
  if (step === "first") return 0;
  if (step === "last") return count - 1;
  return Math.min(count - 1, Math.max(0, index + step));
}
