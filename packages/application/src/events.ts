import type { Job, JobId, JobProgress, RootId, UserId, VfsPath } from "@fdash/domain";
import type { JobQuestion } from "./jobs.ts";
import type { RestartState } from "./restart.ts";

/**
 * Events the core publishes. The transport forwards them to connected clients, filtered by owner
 * where an event carries one.
 */
export type CoreEvent =
  | { readonly type: "job.updated"; readonly job: Job }
  | {
      readonly type: "job.progress";
      readonly jobId: JobId;
      readonly ownerId: UserId;
      readonly progress: JobProgress;
    }
  | {
      readonly type: "job.question";
      readonly jobId: JobId;
      readonly ownerId: UserId;
      readonly question: JobQuestion;
    }
  /** Something changed inside a watched directory (debounced by the watcher adapter). */
  | { readonly type: "fs.changed"; readonly path: VfsPath }
  | { readonly type: "plugins.changed" }
  | { readonly type: "settings.changed"; readonly userId: UserId }
  /** The restart was scheduled, cancelled or is starting (brief 8.4); sent to every client. */
  | { readonly type: "system.restart"; readonly state: RestartState }
  /**
   * Mounted roots were closed while possibly in use (their plugin was disabled or removed, their
   * source file changed or vanished, the provider failed). Tabs showing them move to the folder of
   * the outermost source file. Idle mounts close silently.
   */
  | {
      readonly type: "mounts.closed";
      readonly rootIds: readonly RootId[];
      readonly reason: "pluginUnavailable" | "sourceChanged" | "providerFailed";
    };

export type CoreEventType = CoreEvent["type"];
