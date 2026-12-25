import {
  type AddressResolution,
  type CoreClient,
  type CoreClientError,
  NavigationController,
  type Platform,
  type TabMoveNote,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useEffect, useRef } from "react";
import { errorText } from "../errors/error-text.ts";
import { resolveTypedPath } from "../panel/open-path.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import { useSelectionBack } from "./use-selection-back.ts";

/** Why the address the page was loaded with shows no folder: a core error, or `null` for a file. */
type Unresolved = { readonly path: string; readonly error: CoreClientError | null };

/**
 * The navigation controller of the page (brief 11.12): the address names the active tab's folder,
 * and Back and Forward walk the folder changes of all tabs. The core parses the loaded address,
 * as it does a typed path.
 */
export function createNavigation(
  platform: Platform,
  store: WorkspaceStore,
  client: CoreClient,
): NavigationController {
  return new NavigationController({
    history: platform.history,
    workspace: store,
    resolve: async (text): Promise<AddressResolution> => {
      const result = await resolveTypedPath(client, text);
      if (!result.ok) return { ok: false, error: { path: text, error: result.error } satisfies Unresolved };
      if (result.value === null)
        return { ok: false, error: { path: text, error: null } satisfies Unresolved };
      return { ok: true, location: result.value.location };
    },
  });
}

/**
 * Runs the navigation controller while the shell is shown and lets Back end selection mode first
 * (`useSelectionBack`). A loaded address that shows no folder leaves the roots overview with the
 * reason in the active panel, as a typed path would.
 */
export function useNavigation(
  navigation: NavigationController,
  options: {
    readonly t: TFunction;
    readonly backEndsSelection: boolean;
    readonly run: (commandId: string) => void;
    readonly store: WorkspaceStore;
    /** Shows a message in a panel (`usePanelSignals`). */
    readonly setMessage: (panel: 0 | 1, message: string) => void;
    /** Tells the user that a full panel took no tab for a folder. */
    readonly noteTabMove: (note: TabMoveNote) => void;
  },
): void {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  useEffect(
    () =>
      navigation.start(
        (reason) => {
          const { t, store, setMessage } = optionsRef.current;
          const { path, error } = reason as Unresolved;
          const message = error === null ? t("panel.pathNotFolder", { path }) : errorText(t, error);
          setMessage(store.getState().activePanel, message);
        },
        (commandId) => optionsRef.current.run(commandId),
        (note) => optionsRef.current.noteTabMove(note),
      ),
    [navigation],
  );
  useSelectionBack(navigation, options.backEndsSelection, options.run);
}
