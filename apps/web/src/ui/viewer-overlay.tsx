import { Checkbox, ChoiceList, Icon, IconButton, Modal, ViewerFrame } from "@fdash-app/ui-kit";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFrameStatus } from "../features/frames/frame-desk-context.ts";
import { FrameSlot } from "../features/frames/frame-slot.tsx";
import { FULL_WINDOW_VIEWER } from "../features/viewers/use-viewer-pages.ts";
import type { OpenViewer, useViewers, ViewerQuestion } from "../features/viewers/use-viewers.ts";

export interface ViewerOverlayProps {
  readonly viewers: ReturnType<typeof useViewers>;
  readonly run: (commandId: string) => void;
  readonly isEnabled: (commandId: string) => boolean;
}

/** The open viewer over the window and the "Open with…" question (brief 8.7, owner decision 2026-12-21). */
export function ViewerOverlay({ viewers, run, isEnabled }: ViewerOverlayProps) {
  return (
    <>
      {viewers.open === null ? null : (
        <FullWindowViewer shown={viewers.open} run={run} isEnabled={isEnabled} />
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

/** The viewer's header and the place of its page, which the frame layer draws there. */
function FullWindowViewer({
  shown,
  run,
  isEnabled,
}: Omit<ViewerOverlayProps, "viewers"> & { readonly shown: OpenViewer }) {
  const { t } = useTranslation();
  const { failed, retry } = useFrameStatus(FULL_WINDOW_VIEWER);
  // Where focus goes when the page hands it back (Tab past its last control): the Close button.
  const closeButton = useRef<HTMLButtonElement>(null);
  const focusClose = useCallback(() => closeButton.current?.focus(), []);
  return (
    <ViewerFrame
      title={shown.showing.name}
      closeLabel={t("commands.viewer.close")}
      onClose={() => run("viewer.close")}
      closeRef={closeButton}
      {...(failed
        ? {
            failure: { message: t("viewers.pageFailed"), retryLabel: t("viewers.retry"), onRetry: retry },
          }
        : {})}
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
    >
      <FrameSlot tabId={FULL_WINDOW_VIEWER} onFocusLeave={focusClose} />
    </ViewerFrame>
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
