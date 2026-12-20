import {
  activeTab,
  type PanelIndex,
  type QuickSearchState,
  type Row,
  typeInQuickSearch,
} from "@fdash/web-core";
import { type RefObject, useCallback, useRef, useState } from "react";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";

/** How long quick search keeps collecting typed letters. */
const QUICK_SEARCH_IDLE_MS = 1500;

export type QuickSearch = (QuickSearchState & { readonly panel: PanelIndex }) | null;

/**
 * Quick search (brief 11.6): typed letters move the cursor to the first matching name of the
 * active panel (`typeInQuickSearch`, web-core); the query ends after a pause or with any command.
 */
export function useQuickSearch(
  store: WorkspaceStore,
  rowsRef: RefObject<readonly [readonly Row[], readonly Row[]]>,
  collator: Intl.Collator,
) {
  const [quick, setQuick] = useState<QuickSearch>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const type = useCallback(
    (text: string) => {
      const state = store.getState();
      const panel = state.activePanel;
      const previous = quick !== null && quick.panel === panel ? quick : null;
      const next = typeInQuickSearch(
        previous,
        text,
        rowsRef.current[panel],
        activeTab(state).cursor,
        collator,
      );
      if (next.cursor !== null) store.dispatch({ type: "setCursor", name: next.cursor });
      setQuick({ ...next.state, panel });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setQuick(null), QUICK_SEARCH_IDLE_MS);
    },
    [store, quick, rowsRef, collator],
  );

  const end = useCallback(() => setQuick(null), []);

  return { quick, type, end };
}
