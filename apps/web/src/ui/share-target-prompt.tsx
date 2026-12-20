import { formatPathText, type VfsPathDto } from "@fdash/contracts";
import { Banner } from "@fdash/ui-kit";
import type { SharedFilesSource, TabLocation, UploadFile } from "@fdash/web-core";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { type UploadInto, useShareTarget } from "../features/share/use-share-target.ts";
import { ModalDialog } from "./modal-dialog.tsx";

export interface ShareTargetPromptProps {
  readonly source: SharedFilesSource;
  readonly upload: UploadInto;
  /** The active tab's folder: where shared files go until the folder picker asks (M4 item 4). */
  readonly folder: TabLocation;
  readonly isWritable: (path: VfsPathDto) => boolean;
}

interface Waiting {
  readonly files: readonly UploadFile[];
  readonly resolve: (dir: VfsPathDto | null) => void;
}

/**
 * Files shared by another app (brief 11.9): a notice says they wait, and its action asks to upload
 * them into the active tab's folder. Temporary choice of the folder until the folder picker exists;
 * then `askFolder` opens the picker instead and this notice goes away.
 */
export function ShareTargetPrompt({ source, upload, folder, isWritable }: ShareTargetPromptProps) {
  const { t } = useTranslation();
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [confirming, setConfirming] = useState(false);
  const askFolder = useCallback(
    (files: readonly UploadFile[]) =>
      new Promise<VfsPathDto | null>((resolve) => setWaiting({ files, resolve })),
    [],
  );
  useShareTarget({ source, upload, askFolder });
  if (waiting === null) return null;

  const count = waiting.files.length;
  const target = folder !== null && isWritable(folder) ? folder : null;
  const finish = (dir: VfsPathDto | null) => {
    waiting.resolve(dir);
    setWaiting(null);
    setConfirming(false);
  };
  return (
    <>
      <Banner
        message={t("share.waiting", { count })}
        actionLabel={t("share.uploadHere")}
        onAction={() => setConfirming(true)}
      />
      {confirming ? (
        <ModalDialog title={t("share.title")} onClose={() => setConfirming(false)}>
          <p>
            {target === null
              ? t("share.needFolder")
              : t("share.confirm", { count, folder: formatPathText(target) })}
          </p>
          <ul aria-label={t("share.files")}>
            {waiting.files.map((file, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: shared files may repeat a name; the list never changes while shown
              <li key={index}>{file.name}</li>
            ))}
          </ul>
          <div className="fd-dialog-actions">
            <button type="button" onClick={() => finish(null)}>
              {t("share.discard")}
            </button>
            <button type="button" onClick={() => setConfirming(false)}>
              {t("share.later")}
            </button>
            <button type="button" data-autofocus disabled={target === null} onClick={() => finish(target)}>
              {t("share.upload")}
            </button>
          </div>
        </ModalDialog>
      ) : null}
    </>
  );
}
