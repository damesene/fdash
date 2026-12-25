import { cn } from "@fdash-app/ui-kit";
import { folderData } from "@fdash-app/web-core";
import { useListDraggable } from "../../features/drag/drop-targets.tsx";
import { useDropState } from "../../features/drag/drop-zones.ts";
import { DROP_OVER, TabList } from "../../ui/panel-parts.tsx";
import { PAGE, type PageProps } from "../tab-content.ts";

/**
 * The tab in view: its list is where touches, long-presses and drags start, and a drag stays in
 * it (owner decision 2026-12-21): it is its panel's drop zone, its folder rows and the parent row
 * are drop targets, framed like on the desktop, and the page is outlined for a drop on its folder.
 */
export function FolderPage({ tab, panel, name, view, model, scrollRef }: PageProps) {
  const drag = useListDraggable("list-shown");
  const { zones, highlight } = useDropState();
  const here = highlight !== null && "panel" in highlight && highlight.panel === panel;
  const folder = folderData(tab);
  if (folder === undefined) return null;
  return (
    <section
      aria-label={name}
      className={cn(PAGE, here && highlight.kind === "panel" && DROP_OVER)}
      ref={(element) => {
        drag.setNodeRef(element);
        zones.panel(panel, element);
        zones.list(panel, element);
      }}
      {...drag.listeners}
    >
      <TabList
        tabId={tab.id}
        folder={folder}
        view={view}
        roots={model.roots}
        formats={model.formats}
        active
        focusToken={model.focusToken}
        variant="compact"
        viewportRef={scrollRef}
        dropIndex={here && highlight.kind === "row" ? highlight.index : -1}
        {...model.list}
      />
    </section>
  );
}
