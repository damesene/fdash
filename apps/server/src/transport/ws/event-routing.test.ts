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
});
