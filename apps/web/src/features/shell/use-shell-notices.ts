import type { TFunction } from "i18next";
import { useCallback, useMemo } from "react";
import type { ClipboardEvents } from "../clipboard/use-clipboard.ts";
import { errorText, failureText } from "../errors/error-text.ts";
import type { FileActionEvents } from "../files/use-file-actions.ts";
import { jobName } from "../jobs/job-label-text.ts";
import type { SaveSettings, SettingsPatch } from "../settings/use-settings.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import { useStatusMessages } from "./use-status-messages.ts";

/**
 * The status line's messages (owner decision 2026-12-21, they left the header): what file actions,
 * uploads, the clipboard, settings and user data report, each turned into one translated line
 * here, an error when something failed (it stays until the user acts on it).
 */
export function useShellNotices(options: {
  readonly t: TFunction;
  /** The workspace: a finished transfer or delete clears the selection it acted on. */
  readonly store: WorkspaceStore;
  readonly save: SaveSettings;
  readonly now: () => number;
  /** A size in the user's format (the upload limit). */
  readonly size: (bytes: number) => string;
}) {
  const { t, store, save, size } = options;
  const clearSelection = useCallback(
    () => store.dispatch({ type: "select", names: [], mode: "replace" }),
    [store],
  );
  const status = useStatusMessages(options.now);
  const setNotice = status.post;

  const fileEvents = useMemo(
    (): FileActionEvents => ({
      onStarted: (label) => setNotice(t("jobs.started", { label: jobName(t, label) })),
      // An upload is a job (ADR-0029): its start and its end are said like any job's.
      onUnreadable: (paths) =>
        setNotice(t("upload.unreadable", { count: paths.length, name: paths[0] ?? "" }), "error"),
      onUploadFailed: (error) => setNotice(t("upload.failed", { message: errorText(t, error) }), "error"),
      onUploadTooLarge: (name, maxBytes) =>
        setNotice(
          name === undefined
            ? t("upload.tooLargeAny", { limit: size(maxBytes) })
            : t("upload.tooLarge", { name, limit: size(maxBytes) }),
          "error",
        ),
      onUploadBusy: () => setNotice(t("upload.busy")),
      onSubmitted: (action) => {
        if (action.kind === "transfer" || action.kind === "delete") clearSelection();
      },
      onAbandoned: () => setNotice(t("fileActions.abandoned")),
      onFailed: (error) => setNotice(t("drag.failed", { message: errorText(t, error) }), "error"),
    }),
    [t, clearSelection, setNotice, size],
  );

  const clipboardEvents: ClipboardEvents = {
    onStored: (mode, count) => {
      clearSelection();
      setNotice(t(mode === "copy" ? "clipboard.copied" : "clipboard.cut", { count }));
    },
    onPasted: (label) => setNotice(t("jobs.started", { label: jobName(t, label) })),
    onFailed: (error) => setNotice(t("clipboard.failed", { message: errorText(t, error) }), "error"),
  };

  const settingsNotSaved = (error: Error) =>
    setNotice(t("settings.failed", { message: failureText(t, error) }), "error");

  /** Saves a settings change and says so (or why not). */
  const saveSettingsPatch = (patch: SettingsPatch, done: string) =>
    save(patch, { onSuccess: () => setNotice(done), onError: settingsNotSaved });

  return { status, setNotice, fileEvents, clipboardEvents, saveSettingsPatch, settingsNotSaved };
}
