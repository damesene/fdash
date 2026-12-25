import { type TabState, viewedName, viewerData } from "@fdash-app/web-core";
import { useViewersView } from "../../features/viewers/viewers-context.ts";
import { PagePlaceholder } from "../page-view.tsx";
import { type NeighbourProps, PAGE, type PageProps, type PanelContentProps } from "../tab-content.ts";
import { ViewerView } from "./viewer-view.tsx";

/** A viewer in a panel of the dual layout; while it covers the window, its panel stays empty behind it. */
export function ViewerPanel({ tab, active, focusToken, onFocus }: PanelContentProps) {
  const { fullWindow } = useViewersView();
  if (fullWindow && active) return <div />;
  // A tab of its own for every viewer: another one starts with a header of its own, and takes the focus.
  return (
    <ViewerView
      key={tab.id}
      tab={tab}
      form="panel"
      active={active}
      focusToken={focusToken}
      onFocus={onFocus}
    />
  );
}

/** A viewer as the shown page of the single layout. A swipe over its page belongs to the page. */
export function ViewerPage({ tab, model }: PageProps) {
  return (
    <div className={PAGE}>
      <ViewerView key={tab.id} tab={tab} form="panel" active focusToken={model.focusToken} />
    </div>
  );
}

/** A viewer beside the shown page: its page is not loaded for it, so its file is named. */
export function ViewerNeighbour({ tab, name }: NeighbourProps) {
  const data = viewerData(tab);
  return (
    <section aria-label={name} className={`${PAGE} place-content-center`}>
      {data === undefined ? null : <PagePlaceholder name={viewedName(data)} icon="file" />}
    </section>
  );
}

/** A viewer over the whole window (plan 3.2), instead of in its panel. */
export function ViewerWindow({ tab }: { readonly tab: TabState }) {
  return <ViewerView key={tab.id} tab={tab} form="window" active focusToken={1} />;
}
