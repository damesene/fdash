import { viewedName, viewerData } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import { useViewersView } from "../../features/viewers/viewers-context.ts";
import { type PageTool, PageView, type PageViewPlace } from "../page-view.tsx";

const CLOSE = { id: "viewer.close", label: "commands.viewer.close" } as const;

/** The commands with a button in the header. */
const TOOLS: readonly PageTool[] = [
  { id: "viewer.switch", icon: "openWith", label: "commands.viewer.switch" },
  { id: "viewer.fullWindow", icon: "fullWindow", label: "commands.viewer.fullWindow" },
  { id: "viewer.inPanel", icon: "leaveFullWindow", label: "commands.viewer.inPanel" },
  { id: "viewer.attach", icon: "attachTab", label: "commands.viewer.attach" },
];

/** A viewer's tab. One whose plugin is gone can still be opened with another viewer. */
export function ViewerView(place: PageViewPlace) {
  const { t } = useTranslation();
  const { loaded, viewerOf } = useViewersView();
  const data = viewerData(place.tab);
  if (data === undefined) return null;
  const missing = loaded && viewerOf(data.viewerId) === undefined ? t("viewers.missing") : undefined;
  return (
    <PageView {...place} name={viewedName(data)} close={CLOSE} tools={TOOLS} missing={missing} icon="file" />
  );
}
