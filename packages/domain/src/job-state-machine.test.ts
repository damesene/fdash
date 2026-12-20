import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { domainError } from "./errors.ts";
import type { JobId, PlanId, UserId } from "./ids.ts";
import { JOB_STATUSES, type Job, type JobStatus } from "./job.ts";
import { createPlanJob } from "./job-factory.ts";
import { canTransition, isActive, isTerminal, JOB_TRANSITIONS, transitionJob } from "./job-state-machine.ts";
import { createPlan } from "./plan.ts";

const plan = createPlan({
  id: "p1" as PlanId,
  title: "t",
  origin: { kind: "core" },
  operations: [],
  conflictPolicy: "ask",
});
const queued = createPlanJob({ id: "j1" as JobId, ownerId: "owner" as UserId, plan, now: 1000 });
const withStatus = (status: JobStatus): Job => ({ ...queued, status });
const failure = domainError("IO_ERROR", "disk");
const statusArb = fc.constantFrom(...JOB_STATUSES);

describe("job state machine", () => {
  it("matches the table in the brief exactly", () => {
    expect(JOB_TRANSITIONS).toEqual({
      draft: ["queued", "cancelled"],
      queued: ["running", "cancelled"],
      running: ["waitingInput", "cancelling", "succeeded", "failed", "interrupted"],
      waitingInput: ["running", "cancelling", "interrupted"],
      cancelling: ["cancelled", "failed", "interrupted"],
      succeeded: [],
      failed: [],
      cancelled: [],
      interrupted: ["queued", "cancelled"],
    });
  });

  it("accepts a transition if and only if the table allows it", async () => {
    await fc.assert(
      fc.property(statusArb, statusArb, (from, to) => {
        const result = transitionJob(withStatus(from), to, { now: 2000, error: failure });
        expect(result.ok).toBe(canTransition(from, to));
        if (!result.ok) {
          expect(result.error.code).toBe("INVALID_TRANSITION");
        }
      }),
    );
  });

  it("random walks only visit allowed statuses and stop at terminal ones", async () => {
    await fc.assert(
      fc.property(fc.array(statusArb, { maxLength: 30 }), (attempts) => {
        let job: Job = queued;
        let now = 1000;
        for (const to of attempts) {
          now += 1;
          const before = job.status;
          const result = transitionJob(job, to, { now, error: failure });
          if (result.ok) {
            expect(JOB_TRANSITIONS[before]).toContain(to);
            job = result.value;
          } else {
            expect(job.status).toBe(before);
          }
          if (isTerminal(job.status)) {
            expect(job.finishedAt).toBeDefined();
          }
        }
        if (job.startedAt !== undefined && job.finishedAt !== undefined) {
          expect(job.finishedAt).toBeGreaterThanOrEqual(job.startedAt);
        }
      }),
    );
  });

  it("terminal statuses have no way out and are never active", () => {
    for (const status of JOB_STATUSES) {
      if (isTerminal(status)) {
        expect(JOB_TRANSITIONS[status]).toEqual([]);
        expect(isActive(status)).toBe(false);
      }
    }
  });

  it("sets startedAt once, on the first run", () => {
    const running = transitionJob(queued, "running", { now: 2000 });
    expect(running.ok && running.value.startedAt).toBe(2000);
    if (!running.ok) return;
    const waiting = transitionJob(running.value, "waitingInput", { now: 3000 });
    if (!waiting.ok) throw new Error("expected ok");
    const again = transitionJob(waiting.value, "running", { now: 4000 });
    expect(again.ok && again.value.startedAt).toBe(2000);
  });

  it("ends waiting for the worker start with any status change (R-B1)", () => {
    const waiting: Job = { ...withStatus("running"), progress: { ...queued.progress, waiting: true } };
    for (const to of ["cancelling", "succeeded", "interrupted"] as const) {
      const next = transitionJob(waiting, to, { now: 2000 });
      expect(next.ok && next.value.progress).toEqual({ phase: "scanning", bytesDone: 0, itemsDone: 0 });
    }
  });

  it("increments attempt when an interrupted job is resumed", () => {
    const resumed = transitionJob(withStatus("interrupted"), "queued", { now: 5000 });
    expect(resumed.ok && resumed.value.attempt).toBe(2);
  });

  it("requires an error to fail and stores it", () => {
    const running = withStatus("running");
    expect(transitionJob(running, "failed", { now: 1 }).ok).toBe(false);
    const failed = transitionJob(running, "failed", { now: 1, error: failure });
    expect(failed.ok && failed.value.error).toEqual(failure);
  });

  it("does not mutate the input job", () => {
    const snapshot = { ...queued, progress: { ...queued.progress } };
    transitionJob(queued, "running", { now: 2000 });
    expect(queued).toEqual(snapshot);
  });

  it("never resumes a job marked as not resumable, but lets it be discarded", () => {
    const interrupted: Job = {
      ...queued,
      status: "interrupted",
      notResumable: { reason: "its plan was stored by an older version that cannot be read" },
    };
    const resumed = transitionJob(interrupted, "queued", { now: 5 });
    expect(!resumed.ok && resumed.error.message).toMatch(/cannot be resumed: its plan/);
    expect(transitionJob(interrupted, "cancelled", { now: 5 }).ok).toBe(true);
  });
});
