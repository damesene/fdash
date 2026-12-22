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
  /** The command context now (whether `navigate.home` can run: a home folder is set). */
  readonly context: AppContext;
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
  const enabled = deps.registry.isEnabled(COMMAND, deps.context);
  const icon = iconOf(deps.registry.get(COMMAND));
  const goHome = (panel: PanelIndex) => {
    deps.store.dispatch({ type: "focusPanel", panel });
    deps.run(COMMAND);
  };
  return (panel, tabId) => (
    <>
      <IconButton
        label={enabled ? deps.t("pathBar.goHome") : deps.t("pathBar.noHome")}
        variant="ghost"
        tabIndex={-1}
        // Not `disabled`: the button keeps its tooltip and its touch target while no home is set.
        aria-disabled={enabled ? undefined : true}
        onClick={() => {
          if (enabled) goHome(panel);
        }}
      >
        <Glyph source={icon} />
      </IconButton>
      {modules(panel, tabId)}
    </>
  );
}
