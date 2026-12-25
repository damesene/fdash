// @vitest-environment happy-dom
import type { JobDto } from "@fdash-app/contracts";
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

type Options = Parameters<typeof usePageTasks>[0];

function setup() {
  const startPluginTask = vi.fn(async () => ({ ok: true as const, value: job("j1", "queued") }));
  const reviewPlan = vi.fn(async () => undefined);
  const dismissCard = vi.fn();
  const base: Options = {
    jobs: [],
    shown: [{ id: "tab" }],
    plugins: { preview: null, reviewPlan },
    dismissCard,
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
  return { show, start, startPluginTask, reviewPlan, dismissCard };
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
    await waitFor(() => expect(reviewPlan).toHaveBeenCalledWith("p1", "j1"));
    show({ jobs: [job("j1", "succeeded", "p1")] });
    expect(reviewPlan).toHaveBeenCalledTimes(1);
    expect(dismissCard).toHaveBeenCalledWith("j1");
  });

  it("leaves a plan on its card when the page is not on screen, or another window started the task", async () => {
    const { show, start, reviewPlan } = setup();
    show({ jobs: [job("j2", "succeeded", "p2")] });
    await start();
    show({ shown: [], jobs: [job("j1", "succeeded", "p1")] });
    show({ jobs: [job("j1", "succeeded", "p1")] });
    expect(reviewPlan).not.toHaveBeenCalled();
  });
});
