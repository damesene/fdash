import { formatPathText } from "@fdash/contracts";
import type { MenuItem } from "@fdash/ui-kit";
import { activeTab, type CommandRegistry, type HotlistItem, hotlistItems } from "@fdash/web-core";
import type { TFunction } from "i18next";
import type { RunExtra } from "../features/shell/use-shell-context.ts";
import type { AppContext } from "./app-shell-parts.ts";
import { iconOf } from "./command-icon.ts";

/** What running a hotlist item means: its command, with the bookmark it opens. */
function extraOf(item: HotlistItem): RunExtra {
  return item.bookmark === undefined ? {} : { targetBookmark: item.bookmark };
}

/**
 * The active tab's bookmark hotlist (`hotlistItems`, web-core) as menu items: bookmarks named as
 * in the bookmarks dialog (their name, else their path), commands by their labels, each enabled as its command says; and the command a
 * chosen item runs.
 */
export function hotlistMenu(
  t: TFunction,
  registry: CommandRegistry<AppContext>,
  context: AppContext,
): {
  readonly items: readonly MenuItem[];
  readonly select: (id: string) => readonly [string, RunExtra] | null;
} {
  const entries = hotlistItems(context.bookmarks, activeTab(context.workspace).location);
  const items = entries.map(
    (item): MenuItem => ({
      id: item.id,
      label:
        item.bookmark === undefined
          ? t(item.labelKey ?? item.commandId)
          : (item.name ?? formatPathText(item.bookmark)),
      icon: iconOf(registry.get(item.commandId)),
      disabled: !registry.isEnabled(item.commandId, { ...context, ...extraOf(item) }),
      ...(item.separatorBefore === true ? { separatorBefore: true } : {}),
    }),
  );
  return {
    items,
    select: (id) => {
      const item = entries.find((candidate) => candidate.id === id);
      return item === undefined ? null : [item.commandId, extraOf(item)];
    },
  };
}
