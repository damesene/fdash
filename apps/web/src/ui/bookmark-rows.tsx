import type { VfsPathDto } from "@fdash/contracts";
import { type ChoiceAction, Glyph } from "@fdash/ui-kit";
import { BOOKMARK_ROW_ITEMS, type CommandRegistry } from "@fdash/web-core";
import type { TFunction } from "i18next";
import type { RunExtra } from "../features/shell/use-shell-context.ts";
import type { AppContext } from "./app-shell-parts.ts";
import { iconOf } from "./command-icon.ts";

/** The buttons of one bookmark's row: they get the bookmark and the name it is shown by. */
export type BookmarkRowActions = (bookmark: VfsPathDto, name: string) => readonly ChoiceAction[];

/**
 * The buttons on each bookmark's row of the bookmarks dialog (`BOOKMARK_ROW_ITEMS`, web-core):
 * Move up, Move down and Remove, named with the bookmark ("Move Movies up"), each enabled as its
 * command says for that bookmark and run by id with it as `targetBookmark`.
 */
export function bookmarkRowActions(
  t: TFunction,
  registry: CommandRegistry<AppContext>,
  context: AppContext,
  run: (commandId: string, extra?: RunExtra) => void,
): BookmarkRowActions {
  return (bookmark, name) =>
    BOOKMARK_ROW_ITEMS.map((item) => ({
      key: item.commandId,
      label: t(item.labelKey, { name }),
      icon: <Glyph source={iconOf(registry.get(item.commandId))} />,
      disabled: !registry.isEnabled(item.commandId, { ...context, targetBookmark: bookmark }),
      onSelect: () => run(item.commandId, { targetBookmark: bookmark }),
    }));
}
