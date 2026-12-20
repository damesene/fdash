import type { VfsPathDto } from "@fdash/contracts";
import type { Platform, SharedFilesSource, UploadFile } from "@fdash/web-core";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { useFolderPicker } from "../folder-picker/use-folder-picker.ts";

/** Uploads files into a folder through the app's upload path; `false` when it cannot start now. */
export type UploadInto = (dir: VfsPathDto, files: readonly UploadFile[]) => Promise<boolean>;

/** Asks the user where shared files go; `null` drops them. */
export type AskFolder = (files: readonly UploadFile[]) => Promise<VfsPathDto | null>;

export interface ShareTargetOptions {
  readonly source: SharedFilesSource;
  readonly upload: UploadInto;
  readonly askFolder: AskFolder;
}

/** How handling a share ended. */
export type ShareOutcome = "uploaded" | "dropped" | "empty" | "busy";

/**
 * Handles share `id` (brief 11.9): takes its files, asks for a folder and uploads them there. The
 * stored files are removed once uploaded or dropped; when the upload cannot start (another one
 * runs), they stay, so opening the share again retries.
 */
export async function handleShare(
  source: SharedFilesSource,
  id: string,
  askFolder: AskFolder,
  upload: UploadInto,
): Promise<ShareOutcome> {
  const files = await source.take(id);
  if (files.length === 0) {
    await source.discard(id);
    return "empty";
  }
  const dir = await askFolder(files);
  if (dir === null) {
    await source.discard(id);
    return "dropped";
  }
  if (!(await upload(dir, files))) return "busy";
  await source.discard(id);
  return "uploaded";
}

/**
 * When the app was opened by another app sharing files with it (the PWA share target), asks where
 * to put them (`askFolder`) and uploads them there. Runs once per page load.
 */
export function useShareTarget({ source, upload, askFolder }: ShareTargetOptions): void {
  const latest = useRef({ upload, askFolder });
  latest.current = { upload, askFolder };
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    const id = source.pendingShare();
    if (id === null) return;
    started.current = true;
    void handleShare(
      source,
      id,
      (files) => latest.current.askFolder(files),
      (dir, files) => latest.current.upload(dir, files),
    );
  }, [source]);
}

/**
 * Files shared by another app (PWA share target, brief 11.9) go to a folder chosen in the folder
 * picker, where only writable folders can be chosen; cancelling the picker discards them. A share
 * is handled as soon as the shell mounts, maybe before the roots have loaded, so the picker asks the
 * latest `isWritable`.
 */
export function useSharedFilesPicker(options: {
  readonly platform: Platform;
  readonly upload: UploadInto;
  readonly picker: ReturnType<typeof useFolderPicker>;
  readonly isWritable: (path: VfsPathDto) => boolean;
}): void {
  const { t } = useTranslation();
  const isWritable = useRef(options.isWritable);
  isWritable.current = options.isWritable;
  useShareTarget({
    source: options.platform.sharedFiles,
    upload: options.upload,
    askFolder: (shared) =>
      options.picker.pick({
        title: t("share.pickerTitle", { count: shared.length }),
        canChoose: (path) => isWritable.current(path),
      }),
  });
}
