/**
 * The one list of tab kinds (ADR-0038). A new kind is a folder next to `folder/` and its entry here.
 * Only `tab-questions.ts` uses the list. A kind's commands must not be imported from here: commands
 * import the workspace model, which imports this list.
 */
import { FOLDER_KIND } from "./folder/folder-kind.ts";
import { PAGE_KIND } from "./page/page-kind.ts";
import type { KindTab, TabKind } from "./tab-kind.ts";
import { VIEWER_KIND } from "./viewer/viewer-kind.ts";

export type TabKinds = ReadonlyMap<string, TabKind<unknown>>;

/** The kinds by id; two kinds with one id are a bug. */
export function tabKinds(kinds: readonly TabKind<unknown>[]): TabKinds {
  const byId = new Map(kinds.map((kind) => [kind.id, kind]));
  if (byId.size !== kinds.length) throw new Error("Two tab kinds have the same id");
  return byId;
}

export const TAB_KINDS: TabKinds = tabKinds([FOLDER_KIND, VIEWER_KIND, PAGE_KIND]);

/** The kind of a tab. A tab of an unknown kind is a bug: a stored one is dropped when it is read. */
export function kindOf(tab: Pick<KindTab, "kindId">): TabKind<unknown> {
  const kind = TAB_KINDS.get(tab.kindId);
  if (kind === undefined) throw new Error(`Unknown tab kind '${tab.kindId}'`);
  return kind;
}
