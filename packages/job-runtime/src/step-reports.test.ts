import { testPath as p } from "@fdash-app/application/testing";
import type { WorkerToSupervisor } from "@fdash-app/contracts";
import { type IntendedStep, stepRef } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { StepReports } from "./step-reports.ts";

const step: IntendedStep = {
  operationIndex: 0,
  ref: stepRef(0, []),
  source: p("/media/a"),
  target: p("/media/b"),
  intent: { source: { kind: "file", size: 1, mtimeMs: 1 } },
};

function setup() {
  const sent: WorkerToSupervisor[] = [];
  const reports = new StepReports((message) => sent.push(message));
  const wait = (evenIfCancelled: boolean) => {
    const waiting = { done: false };
    void reports.intended([step], { evenIfCancelled }).then(() => {
      waiting.done = true;
    });
    return waiting;
  };
  const batches = () =>
    sent.map((message) => (message.type === "stepsIntended" ? message.batch : message.type));
  return { reports, wait, batches };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

describe("steps recorded around a cancel", () => {
  it("ends the wait of steps that will not begin, and not of those a cancelled job still needs", async () => {
    const { reports, wait } = setup();
    const [begun, needed] = [wait(false), wait(true)];
    reports.cancel();
    await settled();
    expect([begun.done, needed.done]).toEqual([true, false]);
    reports.recorded(2);
    await settled();
    expect(needed.done).toBe(true);
  });

  it("sends after a cancel only what the job still needs, and waits for it", async () => {
    const { reports, wait, batches } = setup();
    reports.cancel();
    const [begun, needed] = [wait(false), wait(true)];
    await settled();
    expect(batches()).toEqual([1]);
    expect([begun.done, needed.done]).toEqual([true, false]);
    reports.recorded(1);
    await settled();
    expect(needed.done).toBe(true);
  });
});
