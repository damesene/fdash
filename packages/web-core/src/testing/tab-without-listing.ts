import type { VfsPathDto } from "@fdash-app/contracts";
import { TAB_KINDS } from "../tab-kinds/registry.ts";
import type { TabKind } from "../tab-kinds/tab-kind.ts";
import type { TabState } from "../workspace/workspace-state.ts";

/**
 * A made-up kind of tab that lists nothing but belongs to a folder, as a viewer will to its file's:
 * tests put it next to folder tabs to prove that nothing acts on a folder the user does not see.
 */
const PAGE_KIND: TabKind<{ readonly folder: VfsPathDto }> = {
  id: "test-page",
  inTabSets: false,
  codec: { version: 1, encode: (data) => data, decode: () => undefined },
  namePath: () => ["Page"],
  icon: () => "folder",
  folder: ({ folder }) => folder,
  openPaths: ({ folder }) => [folder],
  openedFromTab: false,
  opener: () => null,
  keys: () => new Map(),
  leaveCommand: "test-page.leave",
  copy: (data) => data,
  detached: null,
};

/** Adds the kind to the registry; the returned function takes it out again (`afterAll`). */
export function addKindWithoutListing(): () => void {
  const kinds = TAB_KINDS as Map<string, TabKind<unknown>>;
  kinds.set(PAGE_KIND.id, PAGE_KIND);
  return () => void kinds.delete(PAGE_KIND.id);
}

/** A tab of that kind belonging to `folder`. */
export function tabWithoutListing(id: string, folder: VfsPathDto): TabState {
  return { id, kindId: PAGE_KIND.id, kindData: { folder }, locked: false };
}

/** The ids of every kind, to compare another list of kinds with. */
export function tabKindIds(): readonly string[] {
  return [...TAB_KINDS.keys()];
}
