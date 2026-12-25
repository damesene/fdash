import type { BrowseContext } from "../../commands/browse-context.ts";
import type { Command } from "../../commands/command-registry.ts";
import { activeTab } from "../../workspace/workspace-state.ts";
import { type ViewerData, viewedName, viewerData } from "./viewer-kind.ts";
import { leaveViewer } from "./viewer-tabs.ts";

const shown = ({ workspace }: BrowseContext): ViewerData | undefined => viewerData(activeTab(workspace));

const fileOf = (data: ViewerData) => ({ path: data.path, name: viewedName(data) });

/** The commands of the active tab when it is a viewer. */
export const VIEWER_TAB_COMMANDS: readonly Command<BrowseContext>[] = [
  {
    // Escape, Back and the header's Close. A locked viewer is left, not closed.
    id: "viewer.close",
    titleKey: "commands.viewer.close",
    icon: "dismiss",
    isEnabled: (context) => shown(context) !== undefined,
    run: (context) => leaveViewer(context, "close"),
  },
  {
    // The key of View (F3): back to the list, the viewer stays open.
    id: "viewer.back",
    titleKey: "commands.viewer.back",
    icon: "back",
    isEnabled: (context) => shown(context) !== undefined,
    run: (context) => leaveViewer(context, "keep"),
  },
  {
    id: "viewer.switch",
    titleKey: "commands.viewer.switch",
    icon: "openWith",
    isEnabled: (context) => {
      const data = shown(context);
      return data !== undefined && context.viewers?.hasOther(fileOf(data), data.viewerId) === true;
    },
    run: (context) => {
      const data = shown(context);
      if (data !== undefined) context.viewers?.chooseViewer(fileOf(data), activeTab(context.workspace).id);
    },
  },
  {
    id: "viewer.fullWindow",
    titleKey: "commands.viewer.fullWindow",
    icon: "fullWindow",
    isEnabled: (context) => shown(context) !== undefined && context.viewers?.fullWindow?.on === false,
    run: (context) => context.viewers?.fullWindow?.set(true),
  },
  {
    id: "viewer.inPanel",
    titleKey: "commands.viewer.inPanel",
    icon: "leaveFullWindow",
    isEnabled: (context) => shown(context) !== undefined && context.viewers?.fullWindow?.on === true,
    run: (context) => context.viewers?.fullWindow?.set(false),
  },
];
