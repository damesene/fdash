import { VIEWER_HEADER_COMMANDS, viewedName, viewerData } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import { useViewersView } from "../../features/viewers/viewers-context.ts";
import { PageView, type PageViewPlace } from "../page-view.tsx";

/** A viewer's tab. One whose plugin is gone can still be opened with another viewer. */
export function ViewerView(place: PageViewPlace) {
  const { t } = useTranslation();
  const { loaded, viewerOf } = useViewersView();
  const data = viewerData(place.tab);
  if (data === undefined) return null;
  const missing = loaded && viewerOf(data.viewerId) === undefined ? t("viewers.missing") : undefined;
  return (
    <PageView
      {...place}
      name={viewedName(data)}
      buttons={VIEWER_HEADER_COMMANDS}
      missing={missing}
      icon="file"
    />
  );
}
