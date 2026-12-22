import type { RootDto } from "@fdash-app/contracts";
import type { TabLocation } from "../workspace/workspace-state.ts";
import { crumbsOf } from "./crumbs.ts";

/** The separator of a tab's long form, as the path row draws it before every folder. */
export const TAB_PATH_SEPARATOR = "/";
/** Stands for the folders a tab's long form leaves out. */
export const TAB_PATH_ELLIPSIS = "\u2026";

/**
 * What a tab shows (owner decision 2026-12-21). A tab whose name is unique in its strip shows the
 * name alone (`start` and `middle` empty). Tabs with the same name but different paths show the
 * start of the path, the root, and its end, the name, with the folders between them left out
 * ("/media/…/audio" and "/work/…/audio"), keeping as many folders before the name as they need to
 * differ ("/media/…/a/audio" and "/media/…/b/audio"); a path that short shows whole.
 */
export interface TabTitle {
  /** The folder's name (the roots overview's label for the roots tab). */
  readonly name: string;
  /** The path's start: the separator, the root and the separator after it ("/media/"), or "". */
  readonly start: string;
  /**
   * The folders kept between the root and the name, each followed by the separator, after the
   * ellipsis where folders are left out ("…/a/"), or "". A tab strip that runs out of room elides
   * this part, never the start or the name.
   */
  readonly middle: string;
  /** The tab's accessible name: the name, or for the long form the whole path, nothing left out. */
  readonly title: string;
}

/**
 * The titles of the tabs of one strip. The labels come from the path's crumbs (root label and
 * displayed segment names, inside an archive the archive's chain), so they read like the path
 * row; the joined text is only for display. Tabs open on the same folder keep the short name.
 */
export function tabTitles(
  locations: readonly TabLocation[],
  roots: readonly RootDto[],
  rootsLabel: string,
): readonly TabTitle[] {
  // The crumbs after the roots overview's: the root, then each folder (the roots tab: its label).
  const chains = locations.map((location) => {
    const labels = crumbsOf(location, roots, rootsLabel).map((crumb) => crumb.label);
    return labels.length > 1 ? labels.slice(1) : labels;
  });
  return chains.map((chain, index) => {
    const name = chain.at(-1) ?? "";
    const rivals = chains.filter(
      (other, otherIndex) => otherIndex !== index && other.at(-1) === name && !sameLabels(other, chain),
    );
    if (rivals.length === 0) return { name, start: "", middle: "", title: name };
    const kept = keptFolders(chain, rivals);
    const shown = longForm(chain, kept);
    return { name, start: shown.start, middle: shown.middle, title: longForm(chain, chain.length).text };
  });
}

/** How many labels the long form keeps after the root: the fewest that tell it from every rival. */
function keptFolders(chain: readonly string[], rivals: readonly (readonly string[])[]): number {
  for (let kept = 1; kept < chain.length - 1; kept += 1) {
    const text = longForm(chain, kept).text;
    if (rivals.every((rival) => longForm(rival, kept).text !== text)) return kept;
  }
  return chain.length;
}

/** The long form keeping the root and the last `kept` labels (the name and folders before it). */
function longForm(
  chain: readonly string[],
  kept: number,
): { readonly start: string; readonly middle: string; readonly text: string } {
  const [root = "", ...rest] = chain;
  if (rest.length === 0)
    return { start: TAB_PATH_SEPARATOR, middle: "", text: `${TAB_PATH_SEPARATOR}${root}` };
  const tail = rest.slice(Math.max(0, rest.length - kept));
  const start = `${TAB_PATH_SEPARATOR}${root}${TAB_PATH_SEPARATOR}`;
  const middle = [...(tail.length < rest.length ? [TAB_PATH_ELLIPSIS] : []), ...tail.slice(0, -1)]
    .map((label) => `${label}${TAB_PATH_SEPARATOR}`)
    .join("");
  return { start, middle, text: `${start}${middle}${tail.at(-1) ?? ""}` };
}

function sameLabels(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((label, index) => label === b[index]);
}
