// @vitest-environment happy-dom
import type { JobDto } from "@fdash-app/contracts";
import { JobsDrawer } from "@fdash-app/ui-kit";
import {
  CommandRegistry,
  type CoreClient,
  chooseQuestion,
  INITIAL_QUESTION_STATE,
  JOB_COMMANDS,
  type JobsContext,
  type QuestionState,
} from "@fdash-app/web-core";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFormatters } from "../features/panel/format.ts";
import { DEFAULT_SETTINGS } from "../features/settings/use-settings.ts";
import { createI18n } from "../i18n/i18n.ts";
import { renderWithApp } from "../test-support/render.tsx";
import { jobsSections } from "./job-items.ts";
import { JobQuestions } from "./job-questions.tsx";

afterEach(cleanup);

function job(id: string, status: JobDto["status"], createdAt: number, questionId?: string): JobDto {
  return {
    id,
    kind: "plan",
    status,
    label: { kind: "text", text: `Job ${id}` },
    progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
    createdAt,
    attempt: 1,
    ...(questionId === undefined
      ? {}
      : {
          question: {
            questionId,
            kind: "conflict" as const,
            source: { rootId: "work", segments: ["src", `${id}.txt`] },
            target: { rootId: "work", segments: ["dst", `${id}.txt`] },
          },
        }),
  };
}

const { t } = createI18n();
const registry = new CommandRegistry<JobsContext>();
for (const command of JOB_COMMANDS) registry.register(command);

/** The questions and a jobs list wired as the app shell wires them: job commands through a registry. */
function Harness({
  jobs,
  onNotice,
  onRun,
}: {
  readonly jobs: readonly JobDto[];
  readonly onNotice: (message: string, kind?: "info" | "error") => void;
  readonly onRun: (jobId: string, action: string) => void;
}) {
  const [questions, setQuestions] = useState<QuestionState>(INITIAL_QUESTION_STATE);
  const context = (targetJobId: string): JobsContext => ({
    jobs,
    targetJobId,
    toggleJobs: () => undefined,
    toggleJobsPin: () => undefined,
    showJob: () => undefined,
    dismissJobCard: () => undefined,
    answerJob: (id) => {
      const chosen = jobs.find((known) => known.id === id);
      if (chosen !== undefined) setQuestions((state) => chooseQuestion(state, chosen));
    },
    runJobAction: onRun,
  });
  return (
    <>
      <JobsDrawer
        title="Jobs"
        emptyText="No jobs."
        sections={jobsSections(
          t,
          jobs,
          (commandId, jobId) => registry.isEnabled(commandId, context(jobId)),
          () => [],
        )}
        onAction={(jobId, actionId) => void registry.execute(actionId, context(jobId))}
      />
      <JobQuestions
        jobs={jobs}
        onAsked={() => undefined}
        elsewhere={new Set()}
        loaded
        roots={[]}
        formats={createFormatters(DEFAULT_SETTINGS)}
        questions={questions}
        onQuestions={setQuestions}
        onNotice={onNotice}
      />
    </>
  );
}

const conflict = () => screen.queryByRole("dialog", { name: "Item exists" });
const closeQuestion = () => {
  const dialog = conflict();
  if (dialog !== null) fireEvent.keyDown(dialog.ownerDocument.activeElement ?? dialog, { key: "Escape" });
};
const drawerJob = (label: string) =>
  within(screen.getByRole("region", { name: "Jobs" })).getByRole("listitem", { name: label });

function show(jobs: readonly JobDto[], client: Partial<CoreClient> = {}) {
  const onNotice = vi.fn();
  const onRun = vi.fn();
  const view = renderWithApp(<Harness jobs={jobs} onNotice={onNotice} onRun={onRun} />, client);
  return {
    onNotice,
    onRun,
    update: (next: readonly JobDto[]) =>
      view.rerender(<Harness jobs={next} onNotice={onNotice} onRun={onRun} />),
  };
}

describe("JobQuestions with the jobs list", () => {
  const first = job("j1", "waitingInput", 1, "q1");
  const second = job("j2", "waitingInput", 2, "q2");

  it("asks the next waiting job's question after one is closed (W-2)", () => {
    show([second, first]);
    expect(conflict()?.textContent).toContain("Job j1:");
    closeQuestion();
    expect(conflict()?.textContent).toContain("Job j2:");
    closeQuestion();
    expect(conflict()).toBeNull();
  });

  it("asks the question of the job whose Answer the user pressed (W-2)", () => {
    show([second, first]);
    closeQuestion();
    closeQuestion();
    fireEvent.click(within(drawerJob("Job j2")).getByRole("button", { name: "Answer Job j2" }));
    expect(conflict()?.textContent).toContain("Job j2:");
    closeQuestion();
    fireEvent.click(within(drawerJob("Job j1")).getByRole("button", { name: "Answer Job j1" }));
    expect(conflict()?.textContent).toContain("Job j1:");
  });

  it("does not carry a failed answer's error to the next question (W-8)", async () => {
    const answerJob = vi.fn(async () => ({
      ok: false as const,
      error: { kind: "api" as const, code: "INVALID_TRANSITION" as const, message: "server text" },
    }));
    show([second, first], { answerJob });
    fireEvent.click(screen.getByRole("button", { name: "Overwrite" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("The job cannot do this in its current state."),
    );
    closeQuestion();
    expect(conflict()?.textContent).toContain("Job j2:");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("names each job in its action buttons and runs the job commands (W-11, W-13)", () => {
    const { onRun } = show([
      job("run", "running", 3),
      job("int", "interrupted", 2),
      job("done", "succeeded", 1),
      job("bad", "failed", 0),
    ]);
    fireEvent.click(within(drawerJob("Job run")).getByRole("button", { name: "Cancel Job run" }));
    fireEvent.click(within(drawerJob("Job int")).getByRole("button", { name: "Remove Job int" }));
    fireEvent.click(within(drawerJob("Job done")).getByRole("button", { name: "Remove Job done" }));
    expect(within(drawerJob("Job done")).queryByRole("button", { name: /^Cancel/ })).toBeNull();
    expect(onRun.mock.calls).toEqual([
      ["run", "cancel"],
      ["int", "discard"],
      ["done", "discard"],
    ]);
  });

  it("announces jobs that end, a failure as an error, but not those that had ended before (W-10)", () => {
    const { onNotice, update } = show([job("a", "running", 2), job("old", "succeeded", 1)]);
    expect(onNotice).not.toHaveBeenCalled();
    act(() =>
      update([
        { ...job("a", "failed", 2), error: { code: "NO_SPACE", message: "x" } },
        job("old", "succeeded", 1),
      ]),
    );
    expect(onNotice).toHaveBeenLastCalledWith("Failed: Job a (There is not enough space.)", "error");
    act(() => update([job("b", "succeeded", 3), job("old", "succeeded", 1)]));
    expect(onNotice).toHaveBeenLastCalledWith("Done: Job b", "info");
    expect(onNotice).toHaveBeenCalledTimes(2);
    // A failure without an error code: no empty parentheses (R-W4).
    act(() => update([job("b", "succeeded", 3), job("c", "running", 4), job("old", "succeeded", 1)]));
    act(() => update([job("b", "succeeded", 3), job("c", "failed", 4), job("old", "succeeded", 1)]));
    expect(onNotice).toHaveBeenLastCalledWith("Failed: Job c", "error");
  });

  it("announces a job that ended well but skipped items as such, not as an error", () => {
    const { onNotice, update } = show([job("a", "running", 1)]);
    act(() => update([{ ...job("a", "succeeded", 1), result: { itemsSkipped: 3 } }]));
    expect(onNotice).toHaveBeenLastCalledWith("Done, 3 skipped: Job a", "info");
    expect(drawerJob("Job a").textContent).toContain("Done, 3 skipped");
  });

  it("closes a question whose answer never arrives, aborts it and ignores its late result (R-W1)", async () => {
    let signal: AbortSignal | undefined;
    let settle: (value: unknown) => void = () => undefined;
    const answerJob = vi.fn(
      (_request: unknown, options: { signal: AbortSignal }) =>
        new Promise((resolve) => {
          signal = options.signal;
          settle = resolve;
        }),
    );
    show([second, first], { answerJob } as unknown as Partial<CoreClient>);
    fireEvent.click(screen.getByRole("button", { name: "Overwrite" }));
    expect(screen.getByRole("button", { name: "Skip" })).toHaveProperty("disabled", true);
    // Escape while the answer is on its way: the question closes, the next one is asked.
    closeQuestion();
    expect(signal?.aborted).toBe(true);
    expect(conflict()?.textContent).toContain("Job j2:");
    expect(screen.getByRole("button", { name: "Skip" })).toHaveProperty("disabled", false);
    // The late failure of the abandoned answer shows nowhere.
    await act(async () => settle({ ok: false, error: { kind: "network", message: "late" } }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(conflict()?.textContent).toContain("Job j2:");
  });
});
