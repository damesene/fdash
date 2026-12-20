import { WsServerMessageSchema } from "@fdash/contracts";
import type { JobId, UserId } from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { routeEvent } from "./event-routing.ts";

const owner = "owner" as UserId;
const other = "other" as UserId;

describe("routeEvent", () => {
  it("sends job.removed only to the job's owner, as a valid message", () => {
    const event = { type: "job.removed", jobId: "job-1" as JobId, ownerId: owner } as const;
    const routed = routeEvent(event, owner);
    expect(routed).toEqual({ type: "job.removed", version: 1, payload: { id: "job-1" } });
    expect(WsServerMessageSchema.safeParse({ seq: 1, ...routed }).success).toBe(true);
    expect(routeEvent(event, other)).toBeUndefined();
  });

  it("sends tab set and bookmark changes only to their owner, as valid messages", () => {
    const changed = { type: "tabSets.changed", userId: owner, id: "work", revision: 3 } as const;
    const deleted = { type: "tabSets.changed", userId: owner, id: "work" } as const;
    const bookmarks = { type: "bookmarks.changed", userId: owner, revision: 2 } as const;
    expect(routeEvent(changed, owner)).toEqual({
      type: "tabSets.changed",
      version: 1,
      payload: { id: "work", revision: 3 },
    });
    expect(routeEvent(deleted, owner)).toEqual({
      type: "tabSets.changed",
      version: 1,
      payload: { id: "work" },
    });
    expect(routeEvent(bookmarks, owner)).toEqual({
      type: "bookmarks.changed",
      version: 1,
      payload: { revision: 2 },
    });
    for (const event of [changed, deleted, bookmarks]) {
      expect(WsServerMessageSchema.safeParse({ seq: 1, ...routeEvent(event, owner) }).success).toBe(true);
      expect(routeEvent(event, other)).toBeUndefined();
    }
  });
});
