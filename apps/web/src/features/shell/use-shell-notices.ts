import type { CoreClientError } from "@fdash/web-core";
import type { TFunction } from "i18next";
import { useMemo } from "react";
import type { ClipboardEvents } from "../clipboard/use-clipboard.ts";
import { errorText, failureText } from "../errors/error-text.ts";
import type { FileActionEvents } from "../files/use-file-actions.ts";
import { jobName } from "../jobs/job-label-text.ts";
import type { SettingsPatch, useSaveSettings } from "../settings/use-settings.ts";
import { useStatusMessages } from "./use-status-messages.ts";

/**
 * The status line's messages (owner decision 2026-12-21, they left the header): what file actions,
 * uploads, the clipboard, settings and user data report, each turned into one translated line
 * here, an error when something failed (it stays until the user acts on it).
 */
export function useShellNotices(options: {
  readonly t: TFunction;
  readonly clearSelection: () => void;
  readonly save: ReturnType<typeof useSaveSettings>;
  readonly now: () => number;
}) {
  const { t, clearSelection, save } = options;
  const status = useStatusMessages(options.now);
  const setNotice = status.post;

  const fileEvents = useMemo(
    (): FileActionEvents => ({
      onStarted: (label) => setNotice(t("jobs.started", { label: jobName(t, label) })),
      onUploading: (count) => setNotice(t("upload.running", { count })),
      onUploaded: ({ uploaded, errors, unreadable }, total) => {
        const first = errors[0];
        const failed = errors.length + unreadable.length;
        // The first reason: a failed upload, else an item of the drop that could not be read.
        const message =
          first === undefined ? t("upload.unreadable", { name: unreadable[0] }) : errorText(t, first.error);
        if (failed === 0) setNotice(t("upload.done", { count: uploaded }));
        else setNotice(t("upload.failed", { count: total, uploaded, failed, message }), "error");
      },
      onUploadBusy: () => setNotice(t("upload.busy")),
      onSubmitted: (action) => {
        if (action.kind === "transfer" || action.kind === "delete") clearSelection();
      },
      onAbandoned: () => setNotice(t("fileActions.abandoned")),
      onFailed: (error) => setNotice(t("drag.failed", { message: errorText(t, error) }), "error"),
    }),
    [t, clearSelection, setNotice],
  );

  const clipboardEvents: ClipboardEvents = {
    onStored: (mode, count) => {
      clearSelection();
      setNotice(t(mode === "copy" ? "clipboard.copied" : "clipboard.cut", { count }));
    },
    onPasted: (label) => setNotice(t("jobs.started", { label: jobName(t, label) })),
    onFailed: (error) => setNotice(t("clipboard.failed", { message: errorText(t, error) }), "error"),
  };

  /** Saves a settings change and says so (or why not). */
  const saveSettingsPatch = (patch: SettingsPatch, done: string) =>
    save.mutate(patch, {
      onSuccess: () => setNotice(done),
      onError: (error) => setNotice(t("settings.failed", { message: failureText(t, error) }), "error"),
    });

  /** Reports a bookmark or tab set change. */
  /** Reports a user data change: `done` on success (null: silent, for repeated moves), else the error. */
  const reportUserData = (promise: Promise<CoreClientError | null>, done: string | null) =>
    void promise.then((error) => {
      if (error !== null) setNotice(t("bookmarks.failed", { message: errorText(t, error) }), "error");
      else if (done !== null) setNotice(done);
    });

  return { status, setNotice, fileEvents, clipboardEvents, saveSettingsPatch, reportUserData };
}
