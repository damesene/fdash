// @vitest-environment happy-dom
import type { PlanDto } from "@fdash-app/contracts";
import { type CoreClient, OpenDialogs } from "@fdash-app/web-core";
import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createI18n } from "../../i18n/i18n.ts";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { usePlanPreview } from "./use-plan-preview.ts";

afterEach(cleanup);

const { t } = createI18n();
const plan: PlanDto = {
  id: "plan-1",
  title: "Organize",
  origin: { kind: "plugin", pluginId: "organizer" },
  operations: [{ type: "mkdir", path: { rootId: "media", segments: ["Movies"] } }],
  conflictPolicy: "skip",
  requiresConfirmation: true,
};
const started = { ok: true, value: { id: "plan-1", status: "queued" } };
const refused = {
  ok: false,
  error: { kind: "api", code: "NOT_FOUND", message: "No", details: { path: "/media/Movies" } },
};

/** The core answers each Run when the test says so. */
function setup() {
  const answers: ((result: object) => void)[] = [];
  const submitJob = vi.fn(() => new Promise((resolve) => void answers.push(resolve)));
  const discardPlan = vi.fn(async () => ({ ok: true, value: null }));
  const notice = vi.fn();
  const onStarted = vi.fn();
  const dialogs = new OpenDialogs(() => () => undefined);
  const discardJob = vi.fn(async () => ({ ok: true, value: null }));
  const client = { submitJob, discardPlan, discardJob } as unknown as Partial<CoreClient>;
  const { result } = renderHookWithApp(() => usePlanPreview(t, notice, onStarted, dialogs), client);
  act(() => void result.current.showPlan(plan));
  const decide = (run: boolean, excluded?: readonly number[]) =>
    act(() => result.current.decide(run, excluded));
  const answer = (value: object) => act(async () => answers.shift()?.(value));
  return { onStarted, result, submitJob, discardPlan, discardJob, notice, decide, answer };
}

describe("usePlanPreview", () => {
  it("names the files with other names that the user ticked, which the core leaves alone otherwise", async () => {
    const { result, submitJob, decide, answer } = setup();
    const costs = { oldSize: 1, newBytes: 1, bytesToWrite: 1 };
    const edit = { ...costs, hardLinks: 2, takesFrom: [], changes: [], keepsTime: false };
    const path = { rootId: "media", segments: ["a.mp3"] };
    const operation = { type: "writeFile" as const, path, size: 1, sha256: "0".repeat(64), edit };
    decide(false);
    act(() => void result.current.showPlan({ ...plan, operations: [operation, operation] }));
    decide(true, [1]);
    const body = { planId: "plan-1", excludedOperations: [1], separateHardLinks: [0] };
    expect(submitJob.mock.calls).toEqual([[{ body }]]);
    await answer(started);
  });

  it("keeps the plan with the reason when the core refuses it, and closes it once the job started", async () => {
    const { result, submitJob, notice, decide, answer } = setup();
    decide(true, [0]);
    expect(result.current.preview).toEqual({ plan, sending: true, refusal: null });
    // Busy: a second Run sends nothing.
    decide(true);
    expect(submitJob.mock.calls).toEqual([[{ body: { planId: "plan-1", excludedOperations: [0] } }]]);
    await answer(refused);
    const refusal = "/media/Movies: The item does not exist (any more).";
    expect(result.current.preview).toEqual({ plan, sending: false, refusal });
    expect(notice).not.toHaveBeenCalled();
    decide(true);
    expect(result.current.preview?.refusal).toBeNull();
    await answer(started);
    expect(result.current.preview).toBeNull();
    expect(notice).toHaveBeenCalledExactlyOnceWith("Started: Organize");
  });

  it("ends the page's task once its plan runs or is discarded, not while it is refused", async () => {
    const { result, discardJob, onStarted, decide, answer } = setup();
    decide(false);
    act(() => void result.current.showPlan(plan, { pageTaskId: "task-1" }));
    decide(true);
    await answer(refused);
    expect(discardJob).not.toHaveBeenCalled();
    decide(true);
    await answer(started);
    expect(discardJob.mock.calls).toEqual([[{ params: { id: "task-1" } }]]);
    // The job belongs to the tab whose task proposed the plan.
    expect(onStarted.mock.calls).toEqual([["plan-1", "task-1"]]);
    act(() => void result.current.showPlan({ ...plan, id: "plan-2" }, { pageTaskId: "task-2" }));
    decide(false);
    expect(discardJob).toHaveBeenLastCalledWith({ params: { id: "task-2" } });
  });

  it("closes when the answer was lost, as the core may run the plan", async () => {
    for (const cancel of [false, true]) {
      const { result, submitJob, notice, decide, answer } = setup();
      decide(true);
      if (cancel) decide(false);
      await answer({ ok: false, error: { kind: "network", message: "Failed to fetch" } });
      expect(result.current.preview).toBeNull();
      expect(notice).toHaveBeenCalledExactlyOnceWith(
        "It is not known whether Organize started: fdash cannot be reached; check the connection. " +
          "Look at the jobs before you start it again.",
        "error",
      );
      decide(true);
      expect(submitJob).toHaveBeenCalledOnce();
    }
  });

  it("is not replaced by another plan while it is open, not even between two renders", () => {
    const { result } = setup();
    const show = (id: string) => result.current.showPlan({ ...plan, id });
    act(() => expect(show("plan-2")).toBe(false));
    expect(result.current.preview?.plan.id).toBe("plan-1");
    act(() => result.current.decide(false));
    act(() => expect([show("plan-3"), show("plan-4")]).toEqual([true, false]));
    expect(result.current.preview?.plan.id).toBe("plan-3");
  });

  it("closes while the core answers, and leaves a plan shown meanwhile alone", async () => {
    const { result, discardPlan, notice, decide, answer } = setup();
    decide(true);
    decide(false);
    expect(result.current.preview).toBeNull();
    expect(discardPlan).toHaveBeenCalledOnce();
    const next = { ...plan, id: "plan-2" };
    act(() => void result.current.showPlan(next));
    await answer(refused);
    expect(result.current.preview).toEqual({ plan: next, sending: false, refusal: null });
    expect(notice).not.toHaveBeenCalled();
  });
});
