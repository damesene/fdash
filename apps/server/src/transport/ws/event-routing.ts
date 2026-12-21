import { progressToDto, questionToDto, toPathDto } from "@fdash/adapters-node";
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
 * `mounts.closed` goes to a connection only with the closed mounts its tabs show (`mountsInUse`,
 * root keys from `mounts.inUse`). Not forwarded yet, because nothing produces them before their
 * milestone: `fs.changed` (needs the per-connection `watch` set with a read check) and
 * `system.restart` (the restart route, M5 L4). Sending them to everyone would reveal paths in roots
 * a user cannot read.
 */
export function routeEvent(
  event: CoreEvent,
  viewer: UserId,
  mountsInUse: ReadonlySet<string> = new Set(),
): OutgoingEvent | undefined {
  switch (event.type) {
    case "job.updated":
      return event.job.ownerId === viewer
        ? { type: "job.updated", version: 4, payload: { job: toJobDto({ job: event.job }) } }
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
    case "userData.changed":
      return event.userId === viewer
        ? {
            type: "userData.changed",
            version: 1,
            payload: {
              key: event.key,
              ...(event.id === undefined ? {} : { id: event.id }),
              ...(event.revision === undefined ? {} : { revision: event.revision }),
            },
          }
        : undefined;
    case "plugins.changed":
      return { type: "plugins.changed", version: 1, payload: {} };
    case "mounts.closed": {
      const roots = event.roots.filter((root) => mountsInUse.has(root.rootKey));
      return roots.length === 0
        ? undefined
        : {
            type: "mounts.closed",
            version: 1,
            payload: { roots: roots.map(toPathDto), reason: event.reason },
          };
    }
    case "fs.changed":
    case "system.restart":
      return undefined;
  }
}
