import { Checkbox, ChoiceList, Modal } from "@fdash-app/ui-kit";
import type { DownloadFormat } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useState } from "react";

interface DownloadAsDialogProps {
  readonly t: TFunction;
  /** What is downloaded, for the title (a folder's name, or "3 items"). */
  readonly what: string;
  readonly formats: readonly DownloadFormat[];
  /** A format chosen; `always` with "Always use" ticked. */
  readonly onChoose: (format: DownloadFormat, always: boolean) => void;
  readonly onClose: () => void;
}

/**
 * "Download as…": every format the enabled plugins offer, the default first (like "Open with…");
 * "Always use" makes the chosen one the default of Download.
 */
export function DownloadAsDialog({ t, what, formats, onChoose, onClose }: DownloadAsDialogProps) {
  const [always, setAlways] = useState(false);
  return (
    <Modal title={t("folderDownload.title", { what })} onClose={onClose}>
      <ChoiceList
        choices={formats.map((format) => ({
          id: `${format.pluginId}\u0000${format.operationId}`,
          label: t("folderDownload.format", { label: format.label, plugin: format.pluginName }),
          onSelect: () => onChoose(format, always),
        }))}
      />
      <Checkbox label={t("folderDownload.alwaysUse")} checked={always} onCheckedChange={setAlways} />
    </Modal>
  );
}
