import type { RootDto } from "@fdash-app/contracts";
import { activeTab, type Platform, type WorkspaceState } from "@fdash-app/web-core";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { tabTitle } from "./panel-parts.tsx";

/**
 * The page's title names the folder the active tab shows, then the app ("Movies - fdash"), so a
 * screen reader and the browser's tab list tell windows apart (WCAG 2.4.2, m6-accessibility L4).
 */
export function useDocumentTitle(
  platform: Pick<Platform, "setTitle">,
  workspace: WorkspaceState,
  roots: readonly RootDto[],
): void {
  const { t } = useTranslation();
  const folder = tabTitle(activeTab(workspace).location, roots, t("panel.roots"));
  useEffect(() => {
    platform.setTitle(folder === "" ? t("app.title") : t("app.titleWithFolder", { folder }));
  }, [platform, folder, t]);
}
