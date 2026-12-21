import type { VfsPathDto } from "@fdash/contracts";
import type { Platform } from "@fdash/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import type { DroppedItems } from "../drag/drag-environment.ts";
import type { DirectDrop } from "../drag/dragged.ts";
import { HAPTIC_MS } from "../gestures/haptics.ts";
import { rememberJob } from "../jobs/use-jobs.ts";
import { prepareDroppedUpload } from "./drop-upload.ts";
import { executeFileAction } from "./file-actions.ts";
import type { FileActionEvents, useFileActions } from "./use-file-actions.ts";

/**
 * What a drop does (owner decisions 2026-12-20 and 2026-12-21): dragged items are copied or
 * moved as a job, at once with the mouse or as chosen in a finger's drop menu (a name conflict is
 * asked by the job); files from the computer are uploaded, their folders created first.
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
      rememberJob(queryClient, job.value);
      // The dragged selection is done with; a row dragged alone left the selection as it was.
      if (selectionOf !== null) clearSelection(selectionOf);
      events.onStarted(job.value.label);
    },
    [client, queryClient, events, platform, clearSelection],
  );

  /**
   * Files dropped from the computer: the upload is taken at once (a drop while another upload runs
   * or waits is refused with a notice), then the drop is read, its folders created and its files
   * uploaded; what could not be read is reported with the upload.
   */
  const uploadDropped = useCallback(
    (targetDir: VfsPathDto, items: Promise<DroppedItems>) => {
      const started = uploads.uploadPrepared(async () => {
        const dropped = await items;
        const groups = await prepareDroppedUpload(client, targetDir, dropped);
        if (!groups.ok) return groups;
        return { ok: true, value: { groups: groups.value, unreadable: dropped.unreadable } };
      });
      if (!started) events.onUploadBusy();
    },
    [client, events, uploads],
  );

  return { transferNow, uploadDropped };
}
