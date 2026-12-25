import { Checkbox, ChoiceList, Modal } from "@fdash-app/ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { useViewers, ViewerQuestion } from "../features/viewers/use-viewers.ts";

export interface OpenWithDialogProps {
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
export function OpenWithDialog({ question, onChoose, onDownload, onClose }: OpenWithDialogProps) {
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
