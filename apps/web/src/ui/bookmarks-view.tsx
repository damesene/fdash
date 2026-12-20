import {
  type BookmarkDto,
  formatPathText,
  type RootDto,
  type TabSetDto,
  type VfsPathDto,
} from "@fdash/contracts";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

export interface BookmarksViewProps {
  readonly roots: readonly RootDto[];
  readonly bookmarks: readonly BookmarkDto[];
  readonly tabSets: readonly TabSetDto[];
  /** Shows a folder (a root or a bookmark) in the shown tab. */
  readonly onOpen: (path: VfsPathDto) => void;
  /** Opens a saved tab set in place of the open tabs. */
  readonly onOpenTabSet: (tabSetId: string) => void;
}

/**
 * Where to go (brief 11.7 item 2): roots, bookmarks and saved tab sets. The single layout shows it
 * as the phantom page before the first tab; the dual layout in a dialog.
 */
export function BookmarksView(props: BookmarksViewProps) {
  const { t } = useTranslation();
  return (
    <div className="fd-bookmarks">
      <Group label={t("bookmarks.roots")}>
        {props.roots.map((root) => (
          <li key={root.path.rootId}>
            <button type="button" onClick={() => props.onOpen(root.path)}>
              {root.label}
            </button>
          </li>
        ))}
      </Group>
      <Group label={t("bookmarks.bookmarks")} empty={t("bookmarks.noBookmarks")}>
        {props.bookmarks.map((bookmark) => (
          <li key={JSON.stringify(bookmark.path)}>
            <button type="button" onClick={() => props.onOpen(bookmark.path)}>
              {bookmark.label ?? formatPathText(bookmark.path)}
            </button>
          </li>
        ))}
      </Group>
      <Group label={t("bookmarks.tabSets")} empty={t("bookmarks.noTabSets")}>
        {props.tabSets.map((set) => (
          <li key={set.id}>
            <button type="button" onClick={() => props.onOpenTabSet(set.id)}>
              {set.name}
            </button>
          </li>
        ))}
      </Group>
    </div>
  );
}

function Group({
  label,
  empty,
  children,
}: {
  readonly label: string;
  readonly empty?: string;
  readonly children: readonly ReactNode[];
}) {
  return (
    <fieldset className="fd-bookmarks-group">
      <legend>{label}</legend>
      {children.length === 0 && empty !== undefined ? <p>{empty}</p> : <ul>{children}</ul>}
    </fieldset>
  );
}
