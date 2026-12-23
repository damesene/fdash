import { MAX_TABS_PER_PANEL } from "@fdash-app/contracts";
import type { TabMoveNote } from "@fdash-app/web-core";
import type { TFunction } from "i18next";

/** The status line's message after a tab was moved or copied, or could not be (web-core `placeTab`). */
export function tabMoveText(
  t: TFunction,
  note: TabMoveNote,
): { readonly text: string; readonly kind: "info" | "error" } {
  const panel = t(note.panel === 0 ? "tabMenu.leftPanel" : "tabMenu.rightPanel");
  if (note.kind === "full")
    return { text: t("tabMenu.full", { panel, max: MAX_TABS_PER_PANEL }), kind: "error" };
  const { position, count } = note;
  return {
    text: t(note.kind === "moved" ? "tabMenu.moved" : "tabMenu.copied", { panel, position, count }),
    kind: "info",
  };
}
