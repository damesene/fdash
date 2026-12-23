import { formatPathText, frameThemeFragment } from "@fdash-app/contracts";
import {
  Checkbox,
  ChoiceList,
  Icon,
  IconButton,
  Modal,
  usePortalContainer,
  ViewerFrame,
} from "@fdash-app/ui-kit";
import { FRAME_THEME_TOKENS, type Platform } from "@fdash-app/web-core";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCoreClient } from "../features/core-client-context.tsx";
import type { PostMessage } from "../features/shell/use-status-messages.ts";
import { frameCalls, type RunOnFile } from "../features/viewers/frame-calls.ts";
import { useFrameHost } from "../features/viewers/use-frame-host.ts";
import type { OpenViewer, useViewers, ViewerQuestion } from "../features/viewers/use-viewers.ts";

/** Keys the app keeps while a viewer page has the focus: both close the viewer. */
const VIEWER_APP_KEYS = ["Escape", "F3"];

export interface ViewerOverlayProps {
  readonly viewers: ReturnType<typeof useViewers>;
  readonly platform: Pick<Platform, "connectFrame" | "themeTokens">;
  readonly run: (commandId: string) => void;
  readonly isEnabled: (commandId: string) => boolean;
  readonly runOnFile: RunOnFile;
  readonly openFolder: (path: OpenViewer["path"]) => void;
  readonly onNotice: PostMessage;
}

/** The open viewer and the "Open with…" question (brief 8.7, owner decision 2026-12-21). */
export function ViewerOverlay(props: ViewerOverlayProps) {
  const { viewers } = props;
  return (
    <>
      {viewers.open === null ? null : (
        <ViewerPage key={pageKey(viewers.open)} shown={viewers.open} {...props} />
      )}
      {viewers.question === null ? null : (
        <OpenWithDialog
          question={viewers.question}
          onChoose={viewers.choose}
          onDownload={viewers.download}
          onClose={viewers.dismissQuestion}
        />
      )}
    </>
  );
}

function pageKey(open: OpenViewer): string {
  return `${open.viewer.id}\u0000${formatPathText(open.path)}`;
}

function ViewerPage({
  shown,
  viewers,
  platform,
  run,
  isEnabled,
  runOnFile,
  openFolder,
  onNotice,
}: ViewerOverlayProps & { readonly shown: OpenViewer }) {
  const { t, i18n } = useTranslation();
  const client = useCoreClient();
  const { viewer } = shown;
  // The page's host keeps the calls it was made with: they read the file shown now through this.
  const shownNow = useRef(shown.showing.path);
  shownNow.current = shown.showing.path;
  // The theme travels in the page URL's fragment, read once: the page is styled from its first
  // paint (m6-plan item 17); later changes reach it as messages, so the URL never changes.
  const container = usePortalContainer();
  const [themeFragment] = useState(() =>
    frameThemeFragment(platform.themeTokens(container, FRAME_THEME_TOKENS)),
  );
  // Where focus goes when the page hands it back (Tab past its last control): the Close button.
  const closeButton = useRef<HTMLButtonElement>(null);
  const { frameRef, failed, focusEntered } = useFrameHost({
    platform,
    start: {
      pluginId: viewer.pluginId,
      slot: "viewer",
      locale: i18n.language,
      appKeys: VIEWER_APP_KEYS,
      file: { path: shown.path, displayName: shown.name },
    },
    readsFiles: viewer.readsFiles,
    renditions: viewer.renditions,
    settings: viewer.settings,
    calls: frameCalls({
      client,
      pluginId: viewer.pluginId,
      file: () => shownNow.current,
      runOnFile,
      openFolder: (path) => {
        run("viewer.close");
        openFolder(path);
      },
      showMessage: (level, text) => onNotice(text, level === "error" ? "error" : "info"),
      showing: viewers.showing,
    }),
    onKey: () => run("viewer.close"),
    onFocusLeave: () => closeButton.current?.focus(),
    themeKey: viewers.themeKey,
  });
  return (
    <ViewerFrame
      title={shown.showing.name}
      src={`${client.pluginAssetUrl(viewer.pluginId, viewer.pluginVersion, viewer.page)}${themeFragment}`}
      frameLabel={viewer.title}
      closeLabel={t("commands.viewer.close")}
      onClose={() => run("viewer.close")}
      frameRef={frameRef}
      onFrameFocus={focusEntered}
      closeRef={closeButton}
      {...(failed ? { failure: { message: t("viewers.pageFailed"), retryLabel: t("viewers.retry") } } : {})}
      tools={
        isEnabled("viewer.switch") ? (
          <IconButton
            label={t("commands.viewer.switch")}
            variant="ghost"
            onClick={() => run("viewer.switch")}
          >
            <Icon name="openWith" />
          </IconButton>
        ) : null
      }
    />
  );
}

interface OpenWithDialogProps {
  readonly question: ViewerQuestion;
  readonly onChoose: ReturnType<typeof useViewers>["choose"];
  readonly onDownload: () => void;
  readonly onClose: () => void;
}

/** The choice that downloads the file instead; no viewer has this id (viewer ids hold a dot). */
const DOWNLOAD_CHOICE = "download";

/**
 * Every viewer that opens the file, the default first, then Download (owner decision 2026-12-22:
 * a file no viewer opens comes here on tap or Enter, so Download is always offered); "Always use"
 * remembers the viewer chosen.
 */
function OpenWithDialog({ question, onChoose, onDownload, onClose }: OpenWithDialogProps) {
  const { t } = useTranslation();
  const [always, setAlways] = useState(false);
  const { extension, viewers } = question.matches;
  return (
    <Modal title={t("viewers.openWithTitle", { name: question.name })} onClose={onClose}>
      {viewers.length === 0 ? <p className="m-0 text-muted-fg">{t("viewers.noViewer")}</p> : null}
      <ChoiceList
        choices={[
          ...viewers.map((viewer) => ({
            id: viewer.id,
            label: viewer.title,
            onSelect: () => onChoose(viewer, always),
          })),
          { id: DOWNLOAD_CHOICE, label: t("viewers.download"), onSelect: onDownload },
        ]}
      />
      {viewers.length === 0 ? null : extension === "" ? (
        <p className="m-0 text-muted-fg">{t("viewers.noExtension")}</p>
      ) : (
        <Checkbox
          label={t("viewers.alwaysUse", { extension })}
          checked={always}
          onCheckedChange={setAlways}
        />
      )}
    </Modal>
  );
}
