import { folderData } from "@fdash-app/web-core";
import { usePanelView } from "../../features/panel/use-panel-view.ts";
import { TabList } from "../../ui/panel-parts.tsx";
import { type NeighbourProps, PAGE } from "../tab-content.ts";

const ignore = () => undefined;

/** A tab next to the shown one: rendered for paging, but out of reach (inert) until shown. */
export function FolderNeighbour({ tab, name, model }: NeighbourProps) {
  const folder = folderData(tab);
  const view = usePanelView(folder, model.collator, model.narrowing(tab), { beside: true });
  if (folder === undefined) return null;
  return (
    <section aria-label={name} className={PAGE}>
      <TabList
        tabId={tab.id}
        folder={folder}
        view={view}
        roots={model.roots}
        formats={model.formats}
        active={false}
        focusToken={0}
        variant="compact"
        onRowClick={ignore}
        onRowOpen={ignore}
        onSort={ignore}
        onFocus={ignore}
        onPageSize={ignore}
        onDownloadCurrent={ignore}
      />
    </section>
  );
}
