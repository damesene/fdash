import { folderData } from "@fdash-app/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useTouchGestures } from "../../features/gestures/use-touch-gestures.ts";
import { TabPathBar } from "../../ui/panel-parts.tsx";
import type { PathRowProps } from "../tab-content.ts";

/** The shown folder's path bar above the pages of the single layout; a long-press opens its menu. */
export function FolderPathRow(props: PathRowProps) {
  const { t } = useTranslation();
  const [area, setArea] = useState<HTMLElement | null>(null);
  useTouchGestures(area, { viewportWidth: props.viewportWidth, onLongPress: () => props.onPathMenu() });
  const folder = folderData(props.tab);
  if (folder === undefined) return null;
  return (
    <div ref={setArea} className="min-w-0">
      <TabPathBar
        tabId={props.tab.id}
        folder={folder}
        roots={props.roots}
        label={t("panel.path", { panel: props.panelName })}
        editToken={props.editToken}
        onNavigate={props.onNavigate}
        onSubmitPath={props.onSubmitPath}
        onPathDone={props.onPathDone}
        onPathMenu={(anchor) => props.onPathMenu(anchor)}
        end={props.pathRowEnd}
      />
    </div>
  );
}
