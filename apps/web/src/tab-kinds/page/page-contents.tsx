import { pageData, type TabState } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import { useScreenOf } from "../../features/screens/screens-context.ts";
import { useViewersView } from "../../features/viewers/viewers-context.ts";
import { PagePlaceholder, PageView, type PageViewPlace } from "../page-view.tsx";
import { type NeighbourProps, PAGE, type PageProps, type PanelContentProps } from "../tab-content.ts";
import { ScreenPage } from "./screen-page.tsx";

function OwnPage(place: Omit<PageViewPlace, "form">) {
  const { t } = useTranslation();
  const { loaded, pageOf } = useViewersView();
  const data = pageData(place.tab);
  const screen = useScreenOf(data?.pageId);
  if (data === undefined) return null;
  if (screen !== undefined) return <ScreenPage {...place} form="panel" name={data.title} screen={screen} />;
  const page = pageOf(data.pageId);
  const missing = loaded && page === undefined ? t("viewers.pageMissing") : undefined;
  return (
    <PageView
      {...place}
      form="panel"
      name={data.title}
      missing={missing}
      icon="plugin"
      takesFiles={page?.takesFiles === true}
    />
  );
}

/** A plugin's page in a panel of the dual layout. */
export function PagePanel({ tab, active, focusToken, onFocus }: PanelContentProps) {
  // Another page starts with a header of its own, and takes the focus.
  return <OwnPage key={tab.id} tab={tab} active={active} focusToken={focusToken} onFocus={onFocus} />;
}

/** A plugin's page as the shown page of the single layout. A swipe over it belongs to it. */
export function PagePage({ tab, model }: PageProps) {
  return (
    <div className={PAGE}>
      <OwnPage key={tab.id} tab={tab} active focusToken={model.focusToken} />
    </div>
  );
}

/** Beside the shown page: it is not loaded for it, so it is named. */
export function PageNeighbour({ tab, name }: NeighbourProps) {
  return (
    <section aria-label={name} className={`${PAGE} place-content-center`}>
      <PagePlaceholder name={titleOf(tab)} icon="plugin" />
    </section>
  );
}

const titleOf = (tab: TabState): string => pageData(tab)?.title ?? "";
