import type { Job, JobId, JobProgress, UserId, VfsPath } from "@fdash-app/domain";
import type { JobQuestion } from "./jobs.ts";
import type { RestartView } from "./restart.ts";

/**
 * Events the core publishes. The transport forwards each only to the clients allowed to see it
 * (G23): job, settings and per-user data events to their owner's connections, `fs.changed` to
 * connections watching that folder, `mounts.closed` to connections that hold one of the roots in
 * use, and `plugins.changed` and `system.restart` to everyone.
 */
export type CoreEvent =
  /** `holdReason`: a queued job waits because a restart is scheduled (brief 11.11). */
  | { readonly type: "job.updated"; readonly job: Job; readonly holdReason?: "restart" }
  /** The job was removed from the list (discarded); clients drop it. */
  | { readonly type: "job.removed"; readonly jobId: JobId; readonly ownerId: UserId }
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
  | { readonly type: "settings.changed"; readonly userId: UserId; readonly revision: number }
  /**
   * A feature's per-user data changed (ADR-0032): a document (`revision`), an item stored (`id` and
   * `revision`) or deleted (`id` only).
   */
  | {
      readonly type: "userData.changed";
      readonly userId: UserId;
      readonly key: string;
      readonly id?: string;
      readonly revision?: number;
    }
  /** The restart was scheduled, cancelled or is starting (brief 8.4); sent to every client. */
  | { readonly type: "system.restart"; readonly state: RestartView }
  /**
   * Mounted roots were closed while possibly in use (their plugin was disabled or removed, their
   * source file changed or vanished, the provider failed). Tabs showing them move to the folder of
   * the outermost source file. Idle mounts close silently.
   */
  | {
      readonly type: "mounts.closed";
      /** Root directories of the closed mounts (G24): a mount root is a path, not a configured root. */
      readonly roots: readonly VfsPath[];
      readonly reason: "pluginUnavailable" | "sourceChanged" | "providerFailed";
    };

export type CoreEventType = CoreEvent["type"];
