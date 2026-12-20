import { formatPathText, type VfsPathDto } from "@fdash/contracts";
import type { FileAction, Platform, UploadFile } from "@fdash/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import { rememberJob } from "../jobs/use-jobs.ts";
import { listingQueryKey } from "../panel/use-panel-view.ts";
import {
  type ActionInput,
  type DialogAction,
  executeFileAction,
  type UploadOutcome,
  uploadFiles,
} from "./file-actions.ts";

export type FileDialog =
  | {
      readonly kind: "action";
      readonly action: DialogAction;
      readonly busy: boolean;
      readonly error: string | null;
    }
  | {
      readonly kind: "uploadConflict";
      readonly dir: VfsPathDto;
      readonly files: readonly UploadFile[];
      readonly busy: boolean;
    }
  | null;

export interface FileActionEvents {
  /** A job was submitted (its label) or an upload finished. */
  readonly onStarted: (label: string) => void;
  readonly onUploaded: (outcome: UploadOutcome) => void;
  /** The action changed the selection's meaning: clear it. */
  readonly onSubmitted: (action: DialogAction) => void;
}

/**
 * The dialogs of the file commands: what is open, and what confirming it does. Commands only
 * request an action; this hook asks the user and talks to the core.
 */
export function useFileActions(platform: Platform, events: FileActionEvents) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<FileDialog>(null);

  const finishUpload = useCallback(
    (dir: VfsPathDto, outcome: UploadOutcome, files: readonly UploadFile[]) => {
      void queryClient.invalidateQueries({ queryKey: listingQueryKey(formatPathText(dir)) });
      if (outcome.conflicts.length > 0)
        setDialog({ kind: "uploadConflict", dir, files: outcome.conflicts, busy: false });
      else setDialog(null);
      if (outcome.uploaded > 0 || outcome.errors.length > 0 || files.length === 0) events.onUploaded(outcome);
    },
    [queryClient, events],
  );

  const request = useCallback(
    (action: FileAction) => {
      if (action.kind !== "upload") {
        setDialog({ kind: "action", action, busy: false, error: null });
        return;
      }
      void platform.pickFiles().then(async (files) => {
        if (files.length === 0) return;
        finishUpload(action.dir, await uploadFiles(client, action.dir, files, "fail"), files);
      });
    },
    [client, platform, finishUpload],
  );

  const confirm = useCallback(
    async (input: ActionInput) => {
      if (dialog?.kind !== "action") return;
      setDialog({ ...dialog, busy: true, error: null });
      const job = await executeFileAction(client, dialog.action, input);
      if (!job.ok) {
        setDialog({ ...dialog, busy: false, error: job.error.message });
        return;
      }
      rememberJob(queryClient, job.value);
      setDialog(null);
      events.onSubmitted(dialog.action);
      events.onStarted(job.value.label);
    },
    [client, dialog, queryClient, events],
  );

  const resolveUploads = useCallback(
    async (choice: "overwrite" | "rename" | "skip") => {
      if (dialog?.kind !== "uploadConflict") return;
      setDialog({ ...dialog, busy: true });
      finishUpload(dialog.dir, await uploadFiles(client, dialog.dir, dialog.files, choice), dialog.files);
    },
    [client, dialog, finishUpload],
  );

  const close = useCallback(() => setDialog(null), []);
  return { dialog, request, confirm, resolveUploads, close };
}
