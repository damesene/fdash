import { Glyph, IconButton } from "@fdash-app/ui-kit";
import type { CommandRegistry, PanelIndex } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import type { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import type { AppContext } from "./app-shell-parts.ts";
import { iconOf } from "./command-icon.ts";

/** What the path rows' Go home buttons are built from: the shell's commands and workspace. */
export interface GoHomeDeps {
  readonly t: TFunction;
  readonly registry: CommandRegistry<AppContext>;
  readonly store: WorkspaceStore;
  readonly run: (commandId: string) => void;
}

const COMMAND = "navigate.home";

/**
 * The end of every path row (layouts call it per panel, owner decision 2026-12-22): the core's Go
 * home button, then what the feature modules put there (the bookmark button).
 */
export function pathRowEndWithHome(
  deps: GoHomeDeps,
  modules: (panel: PanelIndex, tabId: string) => ReactNode,
): (panel: PanelIndex, tabId: string) => ReactNode {
  const icon = iconOf(deps.registry.get(COMMAND));
  const goHome = (panel: PanelIndex) => {
    deps.store.dispatch({ type: "focusPanel", panel });
    deps.run(COMMAND);
  };
  return (panel, tabId) => (
    <>
      <IconButton
        label={deps.t("pathBar.goHome")}
        variant="ghost"
        tabIndex={-1}
        onClick={() => goHome(panel)}
      >
        <Glyph source={icon} />
      </IconButton>
      {modules(panel, tabId)}
    </>
  );
}
