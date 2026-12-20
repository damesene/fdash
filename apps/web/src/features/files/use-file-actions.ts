import { formatPathText, type VfsPathDto } from "@fdash/contracts";
import {
  type ClientResult,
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
  | { readonly kind: "uploadConflict"; readonly files: readonly UploadFile[] }
  | null;

/** Files to upload into one folder (a dropped folder tree is one group per folder). */
export interface UploadGroup {
  readonly dir: VfsPathDto;
  readonly files: readonly UploadFile[];
}

/** How an upload ended: its outcome, and the dropped items that could not even be read. */
interface UploadReport extends UploadOutcome {
  /** Paths of dropped files or folders the browser could not read; they were skipped. */
  readonly unreadable: readonly string[];
}

/** An upload made ready (a drop read through and its folders created): the files and what was skipped. */
export interface PreparedUpload {
  readonly groups: readonly UploadGroup[];
  readonly unreadable: readonly string[];
}

/** Upload files whose names exist, waiting for the user to choose what to do with them. */
interface UploadQuestion {
  readonly groups: readonly UploadGroup[];
}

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
  /** An upload finished: how many files were sent, how many failed or could not be read. */
  readonly onUploaded: (report: UploadReport, total: number) => void;
  /** Files were dropped while another upload runs or waits: they are not uploaded. */
  readonly onUploadBusy: () => void;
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
 * One upload runs at a time (`uploading`); the upload command is disabled meanwhile and while its
 * question about existing names waits. Uploads run in the background: when one ends, it never
 * touches another dialog (R-W2). Its question waits until no dialog is open: neither one of these
 * file dialogs nor another one of the app (`otherDialogOpen`). Choosing an answer closes the
 * question at once and uploads in the background, so that dialog is never busy.
 */
export function useFileActions(platform: Platform, events: FileActionEvents, otherDialogOpen = false) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const [actionDialog, setActionState] = useState<FileDialog>(null);
  const [question, setQuestionState] = useState<UploadQuestion | null>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const current = useRef<FileDialog>(null);
  const pending = useRef<{ readonly dialog: FileDialog; readonly controller: AbortController } | null>(null);
  const questionRef = useRef<UploadQuestion | null>(null);
  const uploadRunning = useRef(false);
  const setDialog = useCallback((next: FileDialog) => {
    current.current = next;
    setActionState(next);
  }, []);
  const setQuestion = useCallback((next: UploadQuestion | null) => {
    questionRef.current = next;
    setQuestionState(next);
  }, []);
  // The upload question shows only while nothing else is open.
  const dialog: FileDialog =
    actionDialog ??
    (question === null || otherDialogOpen
      ? null
      : { kind: "uploadConflict", files: question.groups.flatMap((group) => group.files) });
  const questionShown = useRef(false);
  questionShown.current = actionDialog === null && question !== null && !otherDialogOpen;

  const runUploads = useCallback(
    async (
      groups: readonly UploadGroup[],
      conflict: "fail" | "overwrite" | "rename",
      unreadable: readonly string[] = [],
    ) => {
      const total = groups.reduce((sum, group) => sum + group.files.length, 0) + unreadable.length;
      // Only folders were dropped (created already): nothing to upload, nothing to say.
      if (total === 0) return;
      uploadRunning.current = true;
      setUploading(total);
      events.onUploading(total);
      try {
        const conflicts: UploadGroup[] = [];
        let uploaded = 0;
        const errors: UploadOutcome["errors"][number][] = [];
        for (const { dir, files } of groups) {
          const outcome = await uploadFiles(client, dir, files, conflict);
          void queryClient.invalidateQueries({ queryKey: listingQueryKey(formatPathText(dir)) });
          if (outcome.conflicts.length > 0) conflicts.push({ dir, files: outcome.conflicts });
          uploaded += outcome.uploaded;
          errors.push(...outcome.errors);
        }
        // Only this upload's own question; any open dialog stays as it is (R-W2).
        if (conflicts.length > 0) setQuestion({ groups: conflicts });
        if (uploaded > 0 || errors.length > 0 || unreadable.length > 0) {
          events.onUploaded(
            { uploaded, errors, conflicts: conflicts.flatMap((group) => group.files), unreadable },
            total,
          );
        }
      } finally {
        uploadRunning.current = false;
        setUploading(null);
      }
    },
    [client, queryClient, events, setQuestion],
  );

  const request = useCallback(
    (action: FileAction | DialogAction) => {
      if (action.kind !== "upload") {
        setDialog({ kind: "action", action, busy: false, error: null });
        return;
      }
      if (uploadRunning.current || questionRef.current !== null) return;
      void platform.pickFiles().then(async (files) => {
        if (files.length === 0 || uploadRunning.current || questionRef.current !== null) return;
        await runUploads([{ dir: action.dir, files }], "fail");
      });
    },
    [platform, runUploads, setDialog],
  );

  /**
   * Uploads files that did not come from the file chooser (shared by another app, dropped from the
   * computer), one group per folder; `false` while another upload runs or waits.
   */
  const uploadGroups = useCallback(
    async (groups: readonly UploadGroup[]): Promise<boolean> => {
      if (uploadRunning.current || questionRef.current !== null) return false;
      if (groups.some((group) => group.files.length > 0)) await runUploads(groups, "fail");
      return true;
    },
    [runUploads],
  );
  const upload = useCallback(
    (dir: VfsPathDto, files: readonly UploadFile[]) => uploadGroups([{ dir, files }]),
    [uploadGroups],
  );

  /**
   * Takes the one upload at once and uploads what `prepare` makes ready (a drop: reading it and
   * creating its folders takes a while, and another drop meanwhile must not slip through);
   * `false`, with `prepare` not called, while another upload runs or waits. A failed
   * preparation is reported and uploads nothing.
   */
  const uploadPrepared = useCallback(
    (prepare: () => Promise<ClientResult<PreparedUpload>>): boolean => {
      if (uploadRunning.current || questionRef.current !== null) return false;
      uploadRunning.current = true;
      // Busy for the Upload command too while the drop is read (no file counted yet).
      setUploading(0);
      void (async () => {
        const prepared = await prepare().catch(
          (error: unknown): ClientResult<PreparedUpload> => ({
            ok: false,
            error: { kind: "protocol", message: String(error) },
          }),
        );
        uploadRunning.current = false;
        setUploading(null);
        if (!prepared.ok) return events.onFailed(prepared.error);
        await runUploads(prepared.value.groups, "fail", prepared.value.unreadable);
      })();
      return true;
    },
    [events, runUploads],
  );

  const confirm = useCallback(
    async (input: DialogInput) => {
      const open = current.current;
      if (open?.kind !== "action" || open.busy) return;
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
      };
      try {
        let targetDir: VfsPathDto | undefined;
        if (action.kind === "drop") {
          const source = action.items[0] === undefined ? undefined : parentOf(action.items[0].path)?.location;
          if (source !== undefined && sameLocation(source, action.targetDir))
            return fail({ kind: "sameFolder" });
        }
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
        if (!mine()) return;
        const job = await executeFileAction(
          client,
          action,
          {
            ...(input.conflictPolicy === undefined ? {} : { conflictPolicy: input.conflictPolicy }),
            ...(input.mode === undefined ? {} : { mode: input.mode }),
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(targetDir === undefined ? {} : { targetDir }),
          },
          options,
        );
        if (!job.ok) return fail({ kind: "core", error: job.error });
        rememberJob(queryClient, job.value);
        if (!mine()) return;
        setDialog(null);
        events.onSubmitted(action);
        events.onStarted(job.value.label);
      } finally {
        if (pending.current?.controller === controller) pending.current = null;
      }
    },
    [client, queryClient, events, setDialog],
  );

  const resolveUploads = useCallback(
    (choice: "overwrite" | "rename" | "skip") => {
      const open = questionRef.current;
      if (open === null || !questionShown.current) return;
      setQuestion(null);
      if (choice !== "skip") void runUploads(open.groups, choice);
    },
    [runUploads, setQuestion],
  );

  /** Closes the open dialog; a request it still runs is aborted and its result ignored (R-W1). */
  const close = useCallback(() => {
    const open = current.current;
    if (open === null) {
      if (questionShown.current) setQuestion(null);
      return;
    }
    const running = pending.current;
    if (running !== null && running.dialog === open) {
      running.controller.abort();
      pending.current = null;
      if (open.kind === "action") events.onAbandoned(open.action);
    }
    setDialog(null);
  }, [events, setDialog, setQuestion]);

  return {
    dialog,
    uploading,
    uploadAsked: question !== null,
    request,
    upload,
    uploadGroups,
    uploadPrepared,
    confirm,
    resolveUploads,
    close,
  };
}
