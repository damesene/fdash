import { Menu, type MenuItem } from "@fdash-app/ui-kit";
import { hotlistItems, hotlistTarget } from "@fdash-app/web-core";
import type { BookmarksState, OpenHotlist } from "./bookmarks-state.ts";

export interface HotlistMenuProps {
  readonly runtime: BookmarksState;
  readonly hotlist: OpenHotlist;
}

/**
 * The hotlist of the active tab (web-core `hotlistItems`): bookmarks named by their label, else
 * their path; commands by their labels; each enabled as its command says. A chosen item runs its
 * command by id, a bookmark with it as `targetItem`.
 */
export function HotlistMenu({ runtime, hotlist }: HotlistMenuProps) {
  const { t, commandState, run } = runtime.host;
  const entries = hotlistItems(runtime.bookmarks, runtime.activeLocation());
  const items = entries.map((item): MenuItem => {
    const state = commandState(item.commandId, hotlistTarget(item));
    return {
      id: item.id,
      label: item.bookmark === undefined ? t(item.labelKey ?? item.commandId) : runtime.nameOf(item.bookmark),
      icon: state.icon,
      disabled: !state.enabled,
      ...(item.separatorBefore === true ? { separatorBefore: true } : {}),
    };
  });
  return (
    <Menu
      label={t("hotlist.title")}
      items={items}
      onSelect={(id) => {
        const item = entries.find((candidate) => candidate.id === id);
        if (item !== undefined) run(item.commandId, hotlistTarget(item));
      }}
      onClose={() => runtime.closeHotlist()}
      {...(hotlist.anchor === null ? {} : { anchor: hotlist.anchor })}
    />
  );
}
