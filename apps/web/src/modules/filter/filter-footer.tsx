import { SearchField } from "@fdash-app/ui-kit";
import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import type { FilterInputSource } from "./filter-snapshot.ts";

export interface FilterFooterProps {
  readonly source: FilterInputSource;
  readonly tabId: string;
}

/**
 * The filter input of a panel's tab (owner decision 2026-12-21): shown while the tab's filter is
 * open, at the bottom of the panel (above its status line; on a phone above the action bar). It
 * takes the focus as the user types in the list, so the query can be corrected; Escape or its X
 * close it, Enter opens the row under the list's cursor (on a phone it only goes to the list), Up
 * and Down move the cursor by a row and go to the list (owner decision 2026-12-24).
 */
export function FilterFooter({ source, tabId }: FilterFooterProps) {
  const { t } = useTranslation();
  const snapshot = useSyncExternalStore(source.subscribe, source.getSnapshot);
  const filter = snapshot.filters[tabId];
  if (filter === undefined) return null;
  return (
    <SearchField
      label={t("filter.label")}
      closeLabel={t("commands.filter.close")}
      value={filter.query}
      focusToken={snapshot.focus?.tabId === tabId ? snapshot.focus.token : -1}
      onFocus={source.focusTaken}
      onChange={(query) => source.setQuery(tabId, query)}
      onClose={() => source.closeByCommand(tabId)}
      onEnter={() => source.enter(tabId)}
      onArrow={(direction) => source.move(tabId, direction)}
    />
  );
}
