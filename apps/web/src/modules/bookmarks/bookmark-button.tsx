import { Icon, IconButton } from "@fdash-app/ui-kit";
import type { PanelIndex } from "@fdash-app/web-core";
import type { BookmarksState } from "./bookmarks-state.ts";

export interface BookmarkButtonProps {
  readonly runtime: BookmarksState;
  readonly panel: PanelIndex;
  readonly tabId: string;
}

/**
 * The bookmark button at the end of a path row (owner decisions 2026-12-20 and 2026-12-21): opens
 * the hotlist of the row's tab; drawn filled while the tab's folder is bookmarked, which its
 * accessible description then also says.
 */
export function BookmarkButton({ runtime, panel, tabId }: BookmarkButtonProps) {
  const { t } = runtime.host;
  const bookmarked = runtime.isTabBookmarked(tabId);
  return (
    <IconButton
      ref={runtime.buttonOf(panel)}
      label={t("hotlist.title")}
      variant="ghost"
      tabIndex={-1}
      aria-haspopup="menu"
      aria-description={bookmarked ? t("hotlist.bookmarked") : undefined}
      onClick={(event) => runtime.openHotlist(panel, event.currentTarget)}
    >
      <Icon name="bookmark" {...(bookmarked ? { className: "fill-current text-accent" } : {})} />
    </IconButton>
  );
}
