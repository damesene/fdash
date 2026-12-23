import { WsServerMessageSchema } from "@fdash-app/contracts";
import {
  createPlan,
  createPlanJob,
  type JobId,
  type PlanId,
  type UserId,
  unwrap,
  VfsPath,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { routeEvent } from "./event-routing.ts";

const owner = "owner" as UserId;
const other = "other" as UserId;

describe("routeEvent", () => {
  it("sends job.updated with a writeFile operation's size and digest, never its content (P-13)", () => {
    const content = new TextEncoder().encode("<movie/>");
    const plan = createPlan({
      id: "plan-1" as PlanId,
      title: "Write",
      origin: { kind: "core" },
      operations: [{ type: "writeFile", path: unwrap(VfsPath.parseText("/media/movie.nfo")), content }],
      conflictPolicy: "ask",
    });
    const job = createPlanJob({ id: "job-1" as JobId, ownerId: owner, plan, now: 1 });
    const routed = routeEvent({ type: "job.updated", job }, owner);
    expect(routed).toMatchObject({ type: "job.updated", version: 7 });
    expect(WsServerMessageSchema.safeParse({ seq: 1, ...routed }).success).toBe(true);
    const text = JSON.stringify(routed);
    expect(text).not.toContain(Buffer.from(content).toString("base64"));
    expect(text).toContain(`"size":${content.byteLength}`);
  });

  it("sends job.removed only to the job's owner, as a valid message", () => {
    const event = { type: "job.removed", jobId: "job-1" as JobId, ownerId: owner } as const;
    const routed = routeEvent(event, owner);
    expect(routed).toEqual({ type: "job.removed", version: 1, payload: { id: "job-1" } });
    expect(WsServerMessageSchema.safeParse({ seq: 1, ...routed }).success).toBe(true);
    expect(routeEvent(event, other)).toBeUndefined();
  });

  it("sends per-user data changes only to their owner, as valid messages", () => {
    const document = { type: "userData.changed", userId: owner, key: "notes", revision: 2 } as const;
    const stored = { type: "userData.changed", userId: owner, key: "sets", id: "a", revision: 5 } as const;
    const deleted = { type: "userData.changed", userId: owner, key: "sets", id: "a" } as const;
    expect(routeEvent(document, owner)?.payload).toEqual({ key: "notes", revision: 2 });
    expect(routeEvent(stored, owner)?.payload).toEqual({ key: "sets", id: "a", revision: 5 });
    expect(routeEvent(deleted, owner)?.payload).toEqual({ key: "sets", id: "a" });
    for (const event of [document, stored, deleted]) {
      expect(WsServerMessageSchema.safeParse({ seq: 1, ...routeEvent(event, owner) }).success).toBe(true);
      expect(routeEvent(event, other)).toBeUndefined();
    }
  });

  it("announces plugin changes to every user, as a valid message", () => {
    for (const viewer of [owner, other]) {
      const routed = routeEvent({ type: "plugins.changed" }, viewer);
      expect(routed).toEqual({ type: "plugins.changed", version: 1, payload: {} });
      expect(WsServerMessageSchema.safeParse({ seq: 1, ...routed }).success).toBe(true);
    }
  });

  it("sends the restart state to every user, as a valid message", () => {
    const event = {
      type: "system.restart",
      state: {
        status: "scheduled",
        mode: "afterJobs",
        requestedAt: 5,
        pendingChanges: true,
        runningJobs: 2,
        startId: "start-1",
      },
    } as const;
    for (const viewer of [owner, other]) {
      const routed = routeEvent(event, viewer);
      expect(routed?.payload).toEqual({ state: event.state });
      expect(WsServerMessageSchema.safeParse({ seq: 1, ...routed }).success).toBe(true);
    }
  });
});
