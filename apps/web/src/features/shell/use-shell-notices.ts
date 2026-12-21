import type { CoreClientError } from "@fdash/web-core";
import type { TFunction } from "i18next";
import { useMemo, useState } from "react";
import type { ClipboardEvents } from "../clipboard/use-clipboard.ts";
import { errorText, failureText } from "../errors/error-text.ts";
import type { FileActionEvents } from "../files/use-file-actions.ts";
import type { SettingsPatch, useSaveSettings } from "../settings/use-settings.ts";

/**
 * The header's short notices: what file actions, uploads, the clipboard, settings and user data
 * report. Each feature's events are turned into one translated line here.
 */
export function useShellNotices(options: {
  readonly t: TFunction;
  readonly clearSelection: () => void;
  readonly save: ReturnType<typeof useSaveSettings>;
}) {
  const { t, clearSelection, save } = options;
  const [notice, setNotice] = useState<string | null>(null);

  const fileEvents = useMemo(
    (): FileActionEvents => ({
      onStarted: (label) => setNotice(t("jobs.started", { label })),
      onUploading: (count) => setNotice(t("upload.running", { count })),
      onUploaded: ({ uploaded, errors, unreadable }, total) => {
        const first = errors[0];
        const failed = errors.length + unreadable.length;
        // The first reason: a failed upload, else an item of the drop that could not be read.
        const message =
          first === undefined ? t("upload.unreadable", { name: unreadable[0] }) : errorText(t, first.error);
        setNotice(
          failed === 0
            ? t("upload.done", { count: uploaded })
            : t("upload.failed", { count: total, uploaded, failed, message }),
        );
      },
      onUploadBusy: () => setNotice(t("upload.busy")),
      onSubmitted: (action) => {
        if (action.kind === "transfer" || action.kind === "delete") clearSelection();
      },
      onAbandoned: () => setNotice(t("fileActions.abandoned")),
      onFailed: (error) => setNotice(t("drag.failed", { message: errorText(t, error) })),
    }),
    [t, clearSelection],
  );

  const clipboardEvents: ClipboardEvents = {
    onStored: (mode, count) => {
      clearSelection();
      setNotice(t(mode === "copy" ? "clipboard.copied" : "clipboard.cut", { count }));
    },
    onPasted: (label) => setNotice(t("jobs.started", { label })),
    onFailed: (error) => setNotice(t("clipboard.failed", { message: errorText(t, error) })),
  };

  /** Saves a settings change and says so (or why not). */
  const saveSettingsPatch = (patch: SettingsPatch, done: string) =>
    save.mutate(patch, {
      onSuccess: () => setNotice(done),
      onError: (error) => setNotice(t("settings.failed", { message: failureText(t, error) })),
    });

  /** Reports a bookmark or tab set change. */
  /** Reports a user data change: `done` on success (null: silent, for repeated moves), else the error. */
  const reportUserData = (promise: Promise<CoreClientError | null>, done: string | null) =>
    void promise.then((error) => {
      if (error !== null) setNotice(t("bookmarks.failed", { message: errorText(t, error) }));
      else if (done !== null) setNotice(done);
    });

  return { notice, setNotice, fileEvents, clipboardEvents, saveSettingsPatch, reportUserData };
}
