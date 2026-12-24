import { formatPathText, type JobLabelDto, type VfsPathDto } from "@fdash-app/contracts";
import {
  type CoreClientError,
  type FileAction,
  type Platform,
  parentOf,
  sameLocation,
  type UploadFile,
} from "@fdash-app/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import { rememberJob, rememberStarted } from "../jobs/use-jobs.ts";
import { resolveTypedPath } from "../panel/open-path.ts";
import { type ActionInput, type DialogAction, executeFileAction } from "./file-actions.ts";
import { type UploadEvents, type UploadQuestion, useUploads } from "./use-uploads.ts";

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
  | { readonly kind: "uploadConflict"; readonly files: readonly UploadFile[] }
  | null;

/** What the dialog of an action sends when confirmed; the typed target is resolved here. */
export interface DialogInput extends Omit<ActionInput, "targetDir"> {
  /** The target folder as the user left it (text form, like the path bar). */
  readonly targetText?: string;
}

export interface FileActionEvents extends UploadEvents {
  /** A job was submitted (its label, which the app renders). */
  readonly onStarted: (label: JobLabelDto) => void;
  /** The action changed the selection's meaning: clear it. */
  readonly onSubmitted: (action: DialogAction) => void;
  /** The user closed a dialog while its request ran: the action may still have started. */
  readonly onAbandoned: (action: DialogAction) => void;
  /** An action started without a dialog (a drop) could not start. */
  readonly onFailed: (error: CoreClientError) => void;
}

/**
 * The dialogs of the file commands: what is open, and what confirming it does. Commands only
 * request an action; this hook asks the user and talks to the core.
 *
 * A dialog can always be closed (R-W1). Closing it while its request runs aborts the request and
 * ignores its late result, so a request that never answers cannot trap the user; a job the core
 * created anyway shows up in the jobs drawer. A result applies only to the dialog that sent it (W-3).
 *
 * Uploads are jobs (`useUploads`, ADR-0029) that run in the background: when one ends, it never
 * touches another dialog (R-W2). Its question about existing names waits until no dialog is open:
 * neither one of these file dialogs nor another one of the app (`otherDialogOpen`). Choosing an
 * answer closes the question at once and the upload goes on in the background.
 */
export function useFileActions(platform: Platform, events: FileActionEvents, otherDialogOpen = false) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const uploads = useUploads(platform, events);
  const [actionDialog, setActionState] = useState<FileDialog>(null);
  const current = useRef<FileDialog>(null);
  const pending = useRef<{ readonly dialog: FileDialog; readonly controller: AbortController } | null>(null);
  const setDialog = useCallback((next: FileDialog) => {
    current.current = next;
    setActionState(next);
  }, []);
  const { question } = uploads;
  // The upload question shows only while nothing else is open.
  const dialog: FileDialog =
    actionDialog ??
    (question === null || otherDialogOpen
      ? null
      : { kind: "uploadConflict", files: existingFiles(question) });
  const questionShown = useRef(false);
  questionShown.current = actionDialog === null && question !== null && !otherDialogOpen;

  const request = useCallback(
    (action: FileAction | DialogAction) => {
      if (action.kind === "upload") uploads.pick(action.dir);
      else setDialog({ kind: "action", action, busy: false, error: null });
    },
    [uploads.pick, setDialog],
  );

  /** Confirms the open action; resolves to whether its job was submitted. */
  const confirm = useCallback(
    async (input: DialogInput): Promise<boolean> => {
      const open = current.current;
      if (open?.kind !== "action" || open.busy) return false;
      const { action } = open;
      const busy = { ...open, busy: true, error: null };
      const controller = new AbortController();
      const options = { signal: controller.signal };
      setDialog(busy);
      pending.current = { dialog: busy, controller };
      // Only the dialog that sent the request takes its result; a closed one takes none.
      const mine = () => current.current === busy && !controller.signal.aborted;
      const fail = (error: ActionError) => {
        if (mine()) setDialog({ ...open, busy: false, error });
        return false;
      };
      try {
        let targetDir: VfsPathDto | undefined;
        if (action.kind === "transfer" && input.targetText !== undefined) {
          const typed = input.targetText.trim();
          if (typed !== formatPathText(action.targetDir)) {
            const resolved = await resolveTypedPath(client, typed, options);
            if (!resolved.ok) return fail({ kind: "core", error: resolved.error });
            // The roots overview is not a folder either: nothing can be copied into it.
            const location = resolved.value?.location ?? null;
            if (location === null) return fail({ kind: "targetNotFolder", path: typed });
            targetDir = location;
          }
          const source = action.items[0] === undefined ? undefined : parentOf(action.items[0].path)?.location;
          if (source !== undefined && sameLocation(source, targetDir ?? action.targetDir))
            return fail({ kind: "sameFolder" });
        }
        if (!mine()) return false;
        const job = await executeFileAction(
          client,
          action,
          {
            ...(input.conflictPolicy === undefined ? {} : { conflictPolicy: input.conflictPolicy }),
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(targetDir === undefined ? {} : { targetDir }),
          },
          options,
        );
        if (!job.ok) return fail({ kind: "core", error: job.error });
        rememberJob(queryClient, job.value);
        if (!mine()) return false;
        setDialog(null);
        events.onSubmitted(action);
        rememberStarted(queryClient, job.value, () => events.onStarted(job.value.label));
        return true;
      } finally {
        if (pending.current?.controller === controller) pending.current = null;
      }
    },
    [client, queryClient, events, setDialog],
  );

  const resolveUploads = useCallback(
    (choice: "overwrite" | "rename" | "skip") => {
      if (questionShown.current) uploads.resolve(choice);
    },
    [uploads.resolve],
  );

  /** Closes the open dialog; a request it still runs is aborted and its result ignored (R-W1). */
  const close = useCallback(() => {
    const open = current.current;
    if (open === null) {
      if (questionShown.current) uploads.dismiss();
      return;
    }
    const running = pending.current;
    if (running !== null && running.dialog === open) {
      running.controller.abort();
      pending.current = null;
      if (open.kind === "action") events.onAbandoned(open.action);
    }
    setDialog(null);
  }, [events, setDialog, uploads.dismiss]);

  /** Closes an inline rename, and nothing else (its editor lost the focus after it ended). */
  const cancelInline = useCallback(() => {
    if (isInlineRename(current.current)) close();
  }, [close]);

  return {
    dialog,
    uploading: uploads.uploading,
    uploadAsked: question !== null,
    request,
    upload: uploads.upload,
    uploadPrepared: uploads.uploadPrepared,
    confirm,
    resolveUploads,
    close,
    cancelInline,
  };
}

/** Whether the open "dialog" is a rename edited in its row (fine input), which no dialog shows. */
export function isInlineRename(dialog: FileDialog): dialog is FileDialog & {
  readonly kind: "action";
  readonly action: Extract<DialogAction, { readonly kind: "rename" }>;
} {
  return dialog?.kind === "action" && dialog.action.kind === "rename" && dialog.action.inline !== undefined;
}

/** The files of an upload question whose names exist, for the dialog. */
function existingFiles(question: UploadQuestion): UploadFile[] {
  return question.existing.flatMap((index) => {
    const item = question.items.files[index];
    return item === undefined ? [] : [item.file];
  });
}
