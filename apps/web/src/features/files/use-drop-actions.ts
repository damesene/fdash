import type { VfsPathDto } from "@fdash/contracts";
import type { Platform } from "@fdash/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import type { DroppedItems } from "../drag/drag-environment.ts";
import type { DirectDrop } from "../drag/drag-layer.tsx";
import { HAPTIC_MS } from "../gestures/haptics.ts";
import { rememberJob } from "../jobs/use-jobs.ts";
import { prepareDroppedUpload } from "./drop-upload.ts";
import { executeFileAction } from "./file-actions.ts";
import type { FileActionEvents, UploadGroup } from "./use-file-actions.ts";

/**
 * What a drop with the mouse does (owner decision 2026-12-20, Total Commander style): dragged
 * items are copied or moved at once as a job (a name conflict is asked by the job), files from the
 * computer are uploaded, their folders created first. No dialog asks before.
 */
export function useDropActions(
  platform: Pick<Platform, "vibrate">,
  events: FileActionEvents,
  /** Clears the selection of a tab (by id: focus may have moved since the drag started). */
  clearSelection: (tabId: string) => void,
  uploads: {
    readonly uploadGroups: (groups: readonly UploadGroup[]) => Promise<boolean>;
    readonly uploadBusy: () => boolean;
  },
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

  const uploadDropped = useCallback(
    async (targetDir: VfsPathDto, items: Promise<DroppedItems>) => {
      if (uploads.uploadBusy()) return;
      const dropped = await items;
      if (dropped.files.length === 0 && dropped.folders.length === 0) return;
      const groups = await prepareDroppedUpload(client, targetDir, dropped);
      if (!groups.ok) return events.onFailed(groups.error);
      await uploads.uploadGroups(groups.value);
    },
    [client, events, uploads],
  );

  return { transferNow, uploadDropped };
}
