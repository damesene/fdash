import { ChoiceList, FieldGroup, Glyph } from "@fdash/ui-kit";
import { BOOKMARK_ROW_ITEMS, bookmarkId } from "@fdash/web-core";
import type { PlacesSectionProps } from "../web-module.ts";
import type { BookmarksState } from "./bookmarks-state.ts";

export interface BookmarksSectionProps extends PlacesSectionProps {
  readonly runtime: BookmarksState;
}

/**
 * The bookmarks of the places view (brief 11.7 item 2): each opens its folder; the buttons after it
 * (`BOOKMARK_ROW_ITEMS`) move it up or down or remove it (owner decision 2026-12-21), named with the
 * bookmark ("Move Movies up") and run by id with it as `targetItem`.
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
