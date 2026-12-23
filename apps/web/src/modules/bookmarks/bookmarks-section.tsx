import { ChoiceList, FieldGroup, Glyph } from "@fdash-app/ui-kit";
import { BOOKMARK_ROW_ITEMS, bookmarkId } from "@fdash-app/web-core";
import type { PlacesSectionProps } from "../web-module.ts";
import type { BookmarksState } from "./bookmarks-state.ts";

export interface BookmarksSectionProps extends PlacesSectionProps {
  readonly runtime: BookmarksState;
}

/**
 * The bookmarks of the places view (brief 11.7 item 2): each opens its folder; the handle before it
 * reorders the list by dragging or with the keyboard (owner decision 2026-12-22, ui-kit
 * `SortableList`, saved by `moveTo`); the buttons after it (`BOOKMARK_ROW_ITEMS`, Remove) are
 * named with the bookmark ("Remove Movies") and run by id with it as `targetItem`.
 */
export function BookmarksSection({ runtime, open }: BookmarksSectionProps) {
  const { t, commandState, run } = runtime.host;
  const bookmarks = runtime.bookmarks;
  return (
    <FieldGroup label={t("bookmarks.bookmarks")}>
      {bookmarks.length === 0 ? (
        <p className="m-0">{t("bookmarks.noBookmarks")}</p>
      ) : (
        <ChoiceList
          sort={{
            onMove: (id, toIndex) => runtime.moveTo(id, toIndex),
            strings: {
              handle: (name) => t("bookmarks.sort.handle", { name }),
              instructions: t("bookmarks.sort.instructions"),
              pickedUp: (name, position, count) => t("bookmarks.sort.pickedUp", { name, position, count }),
              movedTo: (name, position, count) => t("bookmarks.sort.movedTo", { name, position, count }),
              dropped: (name, position, count) => t("bookmarks.sort.dropped", { name, position, count }),
              cancelled: (name, position, count) => t("bookmarks.sort.cancelled", { name, position, count }),
              move: {
                label: (name) => t("bookmarks.sort.handle", { name }),
                up: t("sortMenu.up"),
                down: t("sortMenu.down"),
                top: t("sortMenu.top"),
                bottom: t("sortMenu.bottom"),
              },
            },
          }}
          choices={bookmarks.map((bookmark) => {
            const name = runtime.nameOf(bookmark);
            const target = { targetItem: bookmarkId(bookmark.path) };
            return {
              id: target.targetItem,
              label: name,
              onSelect: () => open(bookmark.path),
              actions: BOOKMARK_ROW_ITEMS.map((item) => {
                const state = commandState(item.commandId, target);
                return {
                  id: item.commandId,
                  label: t(item.labelKey, { name }),
                  icon: <Glyph source={state.icon} />,
                  disabled: !state.enabled,
                  onSelect: () => run(item.commandId, target),
                };
              }),
            };
          })}
        />
      )}
    </FieldGroup>
  );
}
