// @vitest-environment happy-dom
import type { JobDto } from "@fdash-app/contracts";
import { OpenDialogs, TabJobs, type WorkspaceState } from "@fdash-app/web-core";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { usePageTasks } from "./use-page-tasks.ts";

afterEach(cleanup);

const job = (id: string, status: string, planId?: string) =>
  ({
    id,
    label: { type: "plugin", title: "Scan" },
    status,
    task: { pluginId: "board", taskId: "scan", quiet: true },
    result: planId === undefined ? {} : { planId },
  }) as unknown as JobDto;

const WORKSPACE = { panels: [{ tabs: [{ id: "tab" }] }, { tabs: [] }] } as unknown as WorkspaceState;

type Options = Parameters<typeof usePageTasks>[0];

function setup() {
  const startPluginTask = vi.fn(async () => ({ ok: true as const, value: job("j1", "queued") }));
  const reviewPlan = vi.fn<Options["plugins"]["reviewPlan"]>(async () => true);
  const dismissCard = vi.fn();
  const openDialogs = new OpenDialogs(() => () => undefined);
  const base: Options = {
    workspace: WORKSPACE,
    tabJobs: new TabJobs(),
    jobs: [],
    isAttended: (tabId) => tabId === "tab",
    plugins: { preview: null, reviewPlan, openDialogs },
    dismissCard,
    onPlanWaits: () => undefined,
  };
  let options = base;
  const { result, rerender } = renderHookWithApp(() => usePageTasks(options), {
    startPluginTask,
  });
  const show = (next: Partial<Options>) => {
    options = { ...base, ...next };
    rerender();
  };
  const start = () =>
    act(async () => {
      await result.current.start("tab", "board", { taskId: "scan", input: { deep: true } });
    });
  return { openDialogs, show, start, startPluginTask, reviewPlan, dismissCard };
}

describe("usePageTasks (ADR-0045)", () => {
  it("opens the preview of the plan at once, once, and says nothing on the job's card", async () => {
    const { show, start, startPluginTask, reviewPlan, dismissCard } = setup();
    await start();
    expect(startPluginTask).toHaveBeenCalledWith({
      params: { id: "board", taskId: "scan" },
      body: { input: { deep: true } },
    });
    show({ jobs: [job("j1", "running")] });
    expect(reviewPlan).not.toHaveBeenCalled();
    show({ jobs: [job("j1", "succeeded", "p1")] });
    await waitFor(() => expect(reviewPlan).toHaveBeenCalledWith("p1", "j1", expect.any(Function)));
    show({ jobs: [job("j1", "succeeded", "p1")] });
    expect(reviewPlan).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(dismissCard).toHaveBeenCalledWith("j1"));
  });

  it("leaves a plan on its card when the user is elsewhere, or another window started the task", async () => {
    const { show, start, reviewPlan } = setup();
    show({ jobs: [job("j2", "succeeded", "p2")] });
    await start();
    show({ isAttended: () => false, jobs: [job("j1", "succeeded", "p1")] });
    show({ jobs: [job("j1", "succeeded", "p1")] });
    expect(reviewPlan).not.toHaveBeenCalled();
  });

  it("asks again where the user is once the plan is here, and keeps the card of a plan not shown", async () => {
    const { openDialogs, show, start, reviewPlan, dismissCard } = setup();
    let answer: (shown: boolean) => void = () => undefined;
    reviewPlan.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await start();
    show({ jobs: [job("j1", "succeeded", "p1")] });
    const mayOpen = reviewPlan.mock.calls[0]?.[2];
    expect(mayOpen?.()).toBe(true);
    expect(openDialogs.isNone).toBe(false);
    show({ isAttended: () => false, jobs: [job("j1", "succeeded", "p1")] });
    expect(mayOpen?.()).toBe(false);
    await act(async () => answer(false));
    expect(dismissCard).not.toHaveBeenCalled();
    expect(openDialogs.isNone).toBe(true);
  });

  it("opens nothing in the place of a preview: a plan that comes meanwhile stays on its card", async () => {
    const { openDialogs, show, start, startPluginTask, reviewPlan } = setup();
    await start();
    startPluginTask.mockResolvedValue({ ok: true, value: job("j2", "queued") });
    await start();
    show({ jobs: [job("j1", "succeeded", "p1"), job("j2", "running")] });
    const preview = {} as Options["plugins"]["preview"];
    const jobs = [job("j1", "succeeded", "p1"), job("j2", "succeeded", "p2")];
    show({ jobs, plugins: { preview, reviewPlan, openDialogs } });
    show({ jobs });
    await waitFor(() => expect(reviewPlan).toHaveBeenCalledOnce());
  });
});
