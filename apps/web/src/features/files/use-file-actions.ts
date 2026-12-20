import { formatPathText, type VfsPathDto } from "@fdash/contracts";
import {
  type CoreClientError,
  type FileAction,
  type Platform,
  parentOf,
  sameLocation,
  type UploadFile,
} from "@fdash/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import { rememberJob } from "../jobs/use-jobs.ts";
import { resolveTypedPath } from "../panel/open-path.ts";
import { listingQueryKey } from "../panel/use-panel-view.ts";
import {
  type ActionInput,
  type DialogAction,
  executeFileAction,
  type UploadOutcome,
  uploadFiles,
} from "./file-actions.ts";

/** Why the dialog of an action could not go on; the dialog says it in the user's language. */
export type ActionError =
  | { readonly kind: "core"; readonly error: CoreClientError }
  | { readonly kind: "targetNotFolder"; readonly path: string }
  | { readonly kind: "sameFolder" };

export type FileDialog =
  | {
      readonly kind: "action";
      readonly action: DialogAction;
      readonly busy: boolean;
      readonly error: ActionError | null;
    }
  | {
      readonly kind: "uploadConflict";
      readonly dir: VfsPathDto;
      readonly files: readonly UploadFile[];
      readonly busy: boolean;
    }
  | null;

/** What the dialog of an action sends when confirmed; the typed target is resolved here. */
export interface DialogInput extends Omit<ActionInput, "targetDir"> {
  /** The target folder as the user left it (text form, like the path bar). */
  readonly targetText?: string;
}

export interface FileActionEvents {
  /** A job was submitted (its label). */
  readonly onStarted: (label: string) => void;
  /** Uploading `count` files began. */
  readonly onUploading: (count: number) => void;
  /** An upload finished: how many files were sent, how many failed. */
  readonly onUploaded: (outcome: UploadOutcome, total: number) => void;
  /** The action changed the selection's meaning: clear it. */
  readonly onSubmitted: (action: DialogAction) => void;
}

/**
 * The dialogs of the file commands: what is open, and what confirming it does. Commands only
 * request an action; this hook asks the user and talks to the core.
 *
 * While a request runs the dialog stays open and cannot be closed (W-3): the request cannot be
 * taken back, so the dialog shows how it ends. A result applies only to the dialog that sent it.
 * One upload runs at a time (`uploading`); the upload command is disabled meanwhile.
 */
export function useFileActions(platform: Platform, events: FileActionEvents) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const [dialog, setDialogState] = useState<FileDialog>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const current = useRef<FileDialog>(null);
  const uploadRunning = useRef(false);
  const setDialog = useCallback((next: FileDialog) => {
    current.current = next;
    setDialogState(next);
  }, []);

  const runUpload = useCallback(
    async (
      dir: VfsPathDto,
      files: readonly UploadFile[],
      conflict: "fail" | "overwrite" | "rename" | "skip",
    ) => {
      uploadRunning.current = true;
      if (conflict !== "skip") {
        setUploading(files.length);
        events.onUploading(files.length);
      }
      try {
        const outcome = await uploadFiles(client, dir, files, conflict);
        void queryClient.invalidateQueries({ queryKey: listingQueryKey(formatPathText(dir)) });
        if (outcome.conflicts.length > 0)
          setDialog({ kind: "uploadConflict", dir, files: outcome.conflicts, busy: false });
        else setDialog(null);
        if (outcome.uploaded > 0 || outcome.errors.length > 0) events.onUploaded(outcome, files.length);
      } finally {
        uploadRunning.current = false;
        setUploading(null);
      }
    },
    [client, queryClient, events, setDialog],
  );

  const request = useCallback(
    (action: FileAction) => {
      if (action.kind !== "upload") {
        setDialog({ kind: "action", action, busy: false, error: null });
        return;
      }
      if (uploadRunning.current) return;
      void platform.pickFiles().then(async (files) => {
        if (files.length === 0 || uploadRunning.current) return;
        await runUpload(action.dir, files, "fail");
      });
    },
    [platform, runUpload, setDialog],
  );

  const confirm = useCallback(
    async (input: DialogInput) => {
      const open = current.current;
      if (open?.kind !== "action" || open.busy) return;
      const { action } = open;
      const busy = { ...open, busy: true, error: null };
      setDialog(busy);
      // Only the dialog that sent the request takes its result.
      const fail = (error: ActionError) => {
        if (current.current === busy) setDialog({ ...open, busy: false, error });
      };
      let targetDir: VfsPathDto | undefined;
      if (action.kind === "transfer" && input.targetText !== undefined) {
        const typed = input.targetText.trim();
        if (typed !== formatPathText(action.targetDir)) {
          const resolved = await resolveTypedPath(client, typed);
          if (!resolved.ok) return fail({ kind: "core", error: resolved.error });
          if (resolved.value === null) return fail({ kind: "targetNotFolder", path: typed });
          targetDir = resolved.value;
        }
        const source = action.items[0] === undefined ? undefined : parentOf(action.items[0].path)?.location;
        if (source !== undefined && sameLocation(source, targetDir ?? action.targetDir))
          return fail({ kind: "sameFolder" });
      }
      const job = await executeFileAction(client, action, {
        ...(input.conflictPolicy === undefined ? {} : { conflictPolicy: input.conflictPolicy }),
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(targetDir === undefined ? {} : { targetDir }),
      });
      if (!job.ok) return fail({ kind: "core", error: job.error });
      rememberJob(queryClient, job.value);
      if (current.current === busy) setDialog(null);
      events.onSubmitted(action);
      events.onStarted(job.value.label);
    },
    [client, queryClient, events, setDialog],
  );

  const resolveUploads = useCallback(
    async (choice: "overwrite" | "rename" | "skip") => {
      const open = current.current;
      if (open?.kind !== "uploadConflict" || open.busy) return;
      setDialog({ ...open, busy: true });
      await runUpload(open.dir, open.files, choice);
    },
    [runUpload, setDialog],
  );

  /** Closes the open dialog, unless its request is still running. */
  const close = useCallback(() => {
    if (current.current?.busy === true) return;
    setDialog(null);
  }, [setDialog]);

  return { dialog, uploading, request, confirm, resolveUploads, close };
}
