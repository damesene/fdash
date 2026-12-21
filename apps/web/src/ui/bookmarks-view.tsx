import {
  type BookmarkDto,
  formatPathText,
  type RootDto,
  type TabSetDto,
  type VfsPathDto,
} from "@fdash/contracts";
import { type Choice, ChoiceList, FieldGroup } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";
import type { BookmarkRowActions } from "./bookmark-rows.tsx";

export interface BookmarksViewProps {
  readonly roots: readonly RootDto[];
  readonly bookmarks: readonly BookmarkDto[];
  readonly tabSets: readonly TabSetDto[];
  /** Shows a folder (a root or a bookmark) in the shown tab. */
  readonly onOpen: (path: VfsPathDto) => void;
  /** Opens a saved tab set in place of the open tabs. */
  readonly onOpenTabSet: (tabSetId: string) => void;
  /** The buttons after each bookmark: move it up or down, remove it (`bookmarkRowActions`). */
  readonly bookmarkActions: BookmarkRowActions;
}

/**
 * Where to go (brief 11.7 item 2): roots, bookmarks and saved tab sets. The single layout shows it
 * as the phantom page before the first tab; the dual layout in a dialog. Each bookmark can be
 * moved up or down and removed right there (owner decision 2026-12-21).
 */
export function BookmarksView(props: BookmarksViewProps) {
  const { t } = useTranslation();
  return (
    <div className="grid content-start gap-2 overflow-auto px-3 py-2">
      <Group
        label={t("bookmarks.roots")}
        choices={props.roots.map((root) => ({
          key: root.path.rootId,
          label: root.label,
          onSelect: () => props.onOpen(root.path),
        }))}
      />
      <Group
        label={t("bookmarks.bookmarks")}
        empty={t("bookmarks.noBookmarks")}
        choices={props.bookmarks.map((bookmark) => {
          const label = bookmark.label ?? formatPathText(bookmark.path);
          return {
            key: JSON.stringify(bookmark.path),
            label,
            onSelect: () => props.onOpen(bookmark.path),
            actions: props.bookmarkActions(bookmark.path, label),
          };
        })}
      />
      <Group
        label={t("bookmarks.tabSets")}
        empty={t("bookmarks.noTabSets")}
        choices={props.tabSets.map((set) => ({
          key: set.id,
          label: set.name,
          onSelect: () => props.onOpenTabSet(set.id),
        }))}
      />
    </div>
  );
}

function Group({
  label,
  empty,
  choices,
}: {
  readonly label: string;
  readonly empty?: string;
  readonly choices: readonly Choice[];
}) {
  return (
    <FieldGroup label={label}>
      {choices.length === 0 && empty !== undefined ? (
        <p className="m-0">{empty}</p>
      ) : (
        <ChoiceList choices={choices} />
      )}
    </FieldGroup>
  );
}
