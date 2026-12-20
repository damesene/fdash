import { progressToDto, questionToDto } from "@fdash/adapters-node";
import type { CoreEvent } from "@fdash/application";
import type { WsServerMessage } from "@fdash/contracts";
import type { UserId } from "@fdash/domain";
import { toJobDto } from "../http/mappers.ts";

/** A server event without its `seq`, which the connection assigns. */
export type OutgoingEvent = Omit<WsServerMessage, "seq">;

/**
 * The wire form of a core event for one connection's user, or `undefined` when that user must not
 * see it (G23): job, settings, tab set and bookmark events go only to their owner.
 *
 * Not forwarded yet, because nothing produces them before their milestone: `fs.changed` (needs the
 * per-connection `watch` set with a read check, M4), `mounts.closed` (needs `mounts.inUse`, M5) and
 * `system.restart` (the restart route, with its pending-changes and job counts, M5). Sending them to
 * everyone would reveal paths in roots a user cannot read.
 */
export function routeEvent(event: CoreEvent, viewer: UserId): OutgoingEvent | undefined {
  switch (event.type) {
    case "job.updated":
      return event.job.ownerId === viewer
        ? { type: "job.updated", version: 1, payload: { job: toJobDto({ job: event.job }) } }
        : undefined;
    case "job.removed":
      return event.ownerId === viewer
        ? { type: "job.removed", version: 1, payload: { id: event.jobId } }
        : undefined;
    case "job.progress":
      return event.ownerId === viewer
        ? {
            type: "job.progress",
            version: 1,
            payload: { id: event.jobId, progress: progressToDto(event.progress) },
          }
        : undefined;
    case "job.question":
      return event.ownerId === viewer
        ? {
            type: "job.question",
            version: 1,
            payload: { id: event.jobId, question: questionToDto(event.question) },
          }
        : undefined;
    case "settings.changed":
      return event.userId === viewer
        ? { type: "settings.changed", version: 1, payload: { revision: event.revision } }
        : undefined;
    case "tabSets.changed":
      return event.userId === viewer
        ? {
            type: "tabSets.changed",
            version: 1,
            payload:
              event.revision === undefined ? { id: event.id } : { id: event.id, revision: event.revision },
          }
        : undefined;
    case "bookmarks.changed":
      return event.userId === viewer
        ? { type: "bookmarks.changed", version: 1, payload: { revision: event.revision } }
        : undefined;
    case "plugins.changed":
      return { type: "plugins.changed", version: 1, payload: {} };
    case "fs.changed":
    case "mounts.closed":
    case "system.restart":
      return undefined;
  }
}
