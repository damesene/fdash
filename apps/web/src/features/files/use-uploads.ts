import { formatPathText, type JobLabelDto, type VfsPathDto } from "@fdash-app/contracts";
import {
  type ClientResult,
  type CoreClientError,
  firstTooLarge,
  type Platform,
  tooLargeRefusal,
  type UploadFile,
} from "@fdash-app/web-core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { callValue } from "../core-call.ts";
import { useCoreClient } from "../core-client-context.tsx";
import { rememberJob, rememberStarted } from "../jobs/use-jobs.ts";
import { listingQueryKey } from "../panel/listing-queries.ts";
import {
  flatUpload,
  sendUploadFiles,
  startUpload,
  stopWhenJobEnds,
  type UploadItems,
  withoutFiles,
} from "./upload-job.ts";

/** An upload made ready (a drop read through): what to send and the dropped items that could not be read. */
export interface PreparedUpload {
  readonly items: UploadItems;
  /** Paths of dropped files or folders the browser could not read; they are skipped. */
  readonly unreadable: readonly string[];
}

/** An upload whose files' names exist, waiting for the user to choose what to do with them. */
export interface UploadQuestion {
  readonly items: UploadItems;
  /** Indexes in `items.files` of the files whose names exist. */
  readonly existing: readonly number[];
}

export interface UploadEvents {
  /** The upload's job started (its label, which the app renders); its end is announced as a job's. */
  readonly onStarted: (label: JobLabelDto) => void;
  /** Dropped items that could not be read; they were skipped. */
  readonly onUnreadable: (paths: readonly string[]) => void;
  /** Files were dropped while another upload runs or waits: they are not uploaded. */
  readonly onUploadBusy: () => void;
  /** The upload could not start, or its files could not reach the core. */
  readonly onUploadFailed: (error: CoreClientError) => void;
  /**
   * A file is larger than the server takes (`uploads.maxFileMegabytes`): nothing was uploaded.
   * `name` is the file's, when known.
   */
  readonly onUploadTooLarge: (name: string | undefined, maxBytes: number) => void;
}

/**
 * Uploads (owner decision 2026-12-21, ADR-0029): each one is a job on the server, so it shows with
 * its progress in the jobs bar and list on every device, and its X cancels it, which also stops
 * this browser sending. One upload runs at a time here (`uploading`); the Upload command is
 * disabled meanwhile and while its question waits. Existing names are asked about before the job
 * starts (the core answers them instead of starting): Overwrite and Rename start it with that
 * policy, Skip without those files. A file larger than the server's limit (`GET /me`) stops the
 * upload before anything is sent, with a message naming the file and the limit (m6-plan item 10).
 */
export function useUploads(platform: Pick<Platform, "pickFiles">, events: UploadEvents) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: () => callValue(client.me()), staleTime: 60_000 });
  const maxUploadBytes = me.data?.limits.maxUploadFileBytes;
  const [question, setQuestionState] = useState<UploadQuestion | null>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const questionRef = useRef<UploadQuestion | null>(null);
  const running = useRef(false);
  const setQuestion = useCallback((next: UploadQuestion | null) => {
    questionRef.current = next;
    setQuestionState(next);
  }, []);
  const busy = useCallback(() => running.current || questionRef.current !== null, []);

  const run = useCallback(
    async (
      items: UploadItems,
      policy: "ask" | "overwrite" | "rename",
      unreadable: readonly string[] = [],
    ) => {
      if (unreadable.length > 0) events.onUnreadable(unreadable);
      // Nothing readable was dropped: nothing to upload.
      if (items.files.length + items.folders.length === 0) return;
      const fileName = (index: number | undefined) =>
        index === undefined ? undefined : items.files[index]?.file.name;
      const tooLarge = firstTooLarge(
        items.files.map(({ file }) => file.size),
        maxUploadBytes,
      );
      if (tooLarge !== undefined) return events.onUploadTooLarge(fileName(tooLarge.index), tooLarge.maxBytes);
      running.current = true;
      setUploading(items.files.length);
      try {
        const started = await startUpload(client, items, policy);
        if (!started.ok) {
          // The limit was not known yet, or changed: the server says it.
          const refused = tooLargeRefusal(started.error);
          if (refused !== undefined)
            return events.onUploadTooLarge(fileName(refused.index), refused.maxBytes);
          return events.onUploadFailed(started.error);
        }
        if (started.value.kind === "exists") {
          setQuestion({ items, existing: started.value.files });
          return;
        }
        const { job } = started.value;
        rememberStarted(queryClient, job, () => events.onStarted(job.label));
        const controller = new AbortController();
        const unsubscribe = stopWhenJobEnds(client, job.id, controller);
        const sent = await sendUploadFiles(client, job.id, items.files, controller.signal, (next) =>
          rememberJob(queryClient, next),
        ).finally(unsubscribe);
        void queryClient.invalidateQueries({ queryKey: listingQueryKey(formatPathText(items.dir)) });
        // The core announces how its job ended; only a core this browser cannot reach is said here.
        if (!sent.ok && !controller.signal.aborted && sent.error.kind !== "api") {
          events.onUploadFailed(sent.error);
          void client.cancelJob({ params: { id: job.id } });
        }
      } finally {
        running.current = false;
        setUploading(null);
      }
    },
    [client, queryClient, events, setQuestion, maxUploadBytes],
  );

  /** The Upload command: files chosen in the file chooser go into `dir`. */
  const pick = useCallback(
    (dir: VfsPathDto) => {
      if (busy()) return;
      void platform.pickFiles().then(async (files) => {
        if (files.length === 0 || busy()) return;
        await run(flatUpload(dir, files), "ask");
      });
    },
    [platform, run, busy],
  );

  /** Files from elsewhere (shared by another app) into `dir`; `false` while another upload runs or waits. */
  const upload = useCallback(
    async (dir: VfsPathDto, files: readonly UploadFile[]): Promise<boolean> => {
      if (busy()) return false;
      if (files.length > 0) await run(flatUpload(dir, files), "ask");
      return true;
    },
    [run, busy],
  );

  /**
   * Takes the one upload at once and uploads what `prepare` makes ready (a drop: reading it takes a
   * while, and another drop meanwhile must not slip through); `false`, with `prepare` not called,
   * while another upload runs or waits.
   */
  const uploadPrepared = useCallback(
    (prepare: () => Promise<ClientResult<PreparedUpload>>): boolean => {
      if (busy()) return false;
      running.current = true;
      // Busy for the Upload command too while the drop is read (no file counted yet).
      setUploading(0);
      void (async () => {
        const prepared = await prepare().catch(
          (error: unknown): ClientResult<PreparedUpload> => ({
            ok: false,
            error: { kind: "protocol", message: String(error) },
          }),
        );
        running.current = false;
        setUploading(null);
        if (!prepared.ok) return events.onUploadFailed(prepared.error);
        await run(prepared.value.items, "ask", prepared.value.unreadable);
      })();
      return true;
    },
    [events, run, busy],
  );

  /** The user's answer about existing names; the question closes at once and the upload goes on. */
  const resolve = useCallback(
    (choice: "overwrite" | "rename" | "skip") => {
      const open = questionRef.current;
      if (open === null) return;
      setQuestion(null);
      if (choice === "skip") void run(withoutFiles(open.items, open.existing), "ask");
      else void run(open.items, choice);
    },
    [run, setQuestion],
  );

  const dismiss = useCallback(() => setQuestion(null), [setQuestion]);

  return { question, uploading, pick, upload, uploadPrepared, resolve, dismiss };
}
