import type { VfsPathDto } from "@fdash-app/contracts";
import type { Platform } from "@fdash-app/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import type { DroppedItems } from "../drag/drag-environment.ts";
import type { DirectDrop } from "../drag/dragged.ts";
import { HAPTIC_MS } from "../gestures/haptics.ts";
import { rememberStarted } from "../jobs/use-jobs.ts";
import { droppedUpload } from "./drop-upload.ts";
import { executeFileAction } from "./file-actions.ts";
import type { FileActionEvents, useFileActions } from "./use-file-actions.ts";

/**
 * What a drop does (owner decisions 2026-12-20 and 2026-12-21): dragged items are copied or
 * moved as a job, at once with the mouse or as chosen in a finger's drop menu (a name conflict is
 * asked by the job); files from the computer are uploaded as one job with their folders.
 */
export function useDropActions(
  platform: Pick<Platform, "vibrate">,
  events: FileActionEvents,
  /** Clears the selection of a tab (by id: focus may have moved since the drag started). */
  clearSelection: (tabId: string) => void,
  uploads: Pick<ReturnType<typeof useFileActions>, "uploadPrepared">,
) {
  const client = useCoreClient();
  const queryClient = useQueryClient();

  const transferNow = useCallback(
    async ({ items, targetDir, mode, selectionOf }: DirectDrop) => {
      platform.vibrate(HAPTIC_MS);
      const action = { kind: "transfer", mode, items, targetDir } as const;
      const job = await executeFileAction(client, action, { conflictPolicy: "ask" });
      if (!job.ok) return events.onFailed(job.error);
      // The dragged selection is done with; a row dragged alone left the selection as it was.
      if (selectionOf !== null) clearSelection(selectionOf);
      rememberStarted(queryClient, job.value, () => events.onStarted(job.value.label));
    },
    [client, queryClient, events, platform, clearSelection],
  );

  /**
   * Files dropped from the computer: the upload is taken at once (a drop while another upload runs
   * or waits is refused with a notice), then the drop is read and uploaded as one job, its folders
   * with it; what could not be read is reported.
   */
  const uploadDropped = useCallback(
    (targetDir: VfsPathDto, items: Promise<DroppedItems>) => {
      const started = uploads.uploadPrepared(async () => {
        const dropped = await items;
        return {
          ok: true,
          value: { items: droppedUpload(targetDir, dropped), unreadable: dropped.unreadable },
        };
      });
      if (!started) events.onUploadBusy();
    },
    [events, uploads],
  );

  return { transferNow, uploadDropped };
}
