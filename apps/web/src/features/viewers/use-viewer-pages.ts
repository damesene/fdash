import { formatPathText } from "@fdash-app/contracts";
import { FULL_WINDOW_KEYS } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import { useCoreClient } from "../core-client-context.tsx";
import type { FramePage } from "../frames/frame-layer.tsx";
import type { PostMessage } from "../shell/use-status-messages.ts";
import { frameCalls, type RunOnFile } from "./frame-calls.ts";
import type { OpenViewer, useViewers } from "./use-viewers.ts";

/** The place of the viewer over the window among the tabs with a page; it is no tab yet. */
export const FULL_WINDOW_VIEWER = "full-window-viewer";

export interface ViewerPagesDeps {
  readonly viewers: ReturnType<typeof useViewers>;
  readonly run: (commandId: string) => void;
  readonly runOnFile: RunOnFile;
  readonly openFolder: (path: OpenViewer["path"]) => void;
  readonly onNotice: PostMessage;
}

/** The pages of open viewers, for the frame layer: which page, its file and what its calls do. */
export function useViewerPages(deps: ViewerPagesDeps): readonly FramePage[] {
  const { i18n } = useTranslation();
  const client = useCoreClient();
  const { viewers, run } = deps;
  const { open } = viewers;
  if (open === null) return [];
  const { viewer } = open;
  return [
    {
      key: { tabId: FULL_WINDOW_VIEWER, page: `${viewer.id}\u0000${formatPathText(open.path)}` },
      shown: true,
      url: client.pluginAssetUrl(viewer.pluginId, viewer.pluginVersion, viewer.page),
      label: viewer.title,
      host: {
        start: {
          pluginId: viewer.pluginId,
          slot: "viewer",
          locale: i18n.language,
          appKeys: [...FULL_WINDOW_KEYS.keys()],
          file: { path: open.path, displayName: open.name },
        },
        readsFiles: viewer.readsFiles,
        renditions: viewer.renditions,
        settings: viewer.settings,
        calls: frameCalls({
          client,
          pluginId: viewer.pluginId,
          // The page's host keeps the calls it was made with, so the file shown is asked each time.
          file: () => viewers.controls.shown()?.path ?? open.path,
          runOnFile: deps.runOnFile,
          openFolder: (path) => {
            run("viewer.close");
            deps.openFolder(path);
          },
          showMessage: (level, text) => deps.onNotice(text, level === "error" ? "error" : "info"),
          showing: viewers.showing,
        }),
        onKey: (chord) => {
          const commandId = FULL_WINDOW_KEYS.get(chord);
          if (commandId !== undefined) run(commandId);
        },
      },
    },
  ];
}
