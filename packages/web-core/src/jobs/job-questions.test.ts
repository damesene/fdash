import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import {
  chooseQuestion,
  dismissQuestion,
  INITIAL_QUESTION_STATE,
  jobEndings,
  jobStatuses,
  questionToAsk,
} from "./job-questions.ts";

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
            source: { rootId: "w", segments: ["a"] },
            target: { rootId: "w", segments: ["b"] },
          },
        }),
  };
}

describe("questionToAsk", () => {
  const first = job("j1", "waitingInput", 1, "q1");
  const second = job("j2", "waitingInput", 2, "q2");
  const jobs = [second, first, job("j3", "running", 0)];

  it("asks the oldest question first", () => {
    expect(questionToAsk(jobs, INITIAL_QUESTION_STATE)?.id).toBe("j1");
  });

  it("asks the next question once the first is closed, and none after both are", () => {
    const one = dismissQuestion(INITIAL_QUESTION_STATE, "j1", "q1");
    expect(questionToAsk(jobs, one)?.id).toBe("j2");
    expect(questionToAsk(jobs, dismissQuestion(one, "j2", "q2"))).toBeUndefined();
  });

  it("asks the question of the job the user chose, even a closed one", () => {
    const closed = dismissQuestion(dismissQuestion(INITIAL_QUESTION_STATE, "j1", "q1"), "j2", "q2");
    expect(questionToAsk(jobs, chooseQuestion(closed, second))?.id).toBe("j2");
    expect(questionToAsk(jobs, chooseQuestion(INITIAL_QUESTION_STATE, second))?.id).toBe("j2");
    // Closing it again forgets the choice.
    expect(questionToAsk(jobs, dismissQuestion(chooseQuestion(closed, second), "j2", "q2"))).toBeUndefined();
  });

  it("asks a new question of a job whose earlier question was closed", () => {
    const closed = dismissQuestion(INITIAL_QUESTION_STATE, "j1", "q1");
    expect(questionToAsk([job("j1", "waitingInput", 1, "q1b")], closed)?.id).toBe("j1");
  });

  it("asks a later job's question that has the same question id as one answered before", () => {
    // Question ids count per job: every job's first question is q1.
    const answered = dismissQuestion(INITIAL_QUESTION_STATE, "j1", "q1");
    const later = job("j4", "waitingInput", 4, "q1");
    expect(questionToAsk([job("j1", "running", 1), later], answered)?.id).toBe("j4");
  });

  it("falls back to the oldest question when the chosen job no longer asks", () => {
    const state = chooseQuestion(INITIAL_QUESTION_STATE, second);
    expect(questionToAsk([first, job("j2", "running", 2)], state)?.id).toBe("j1");
  });
});

describe("jobEndings", () => {
  it("announces jobs that ended since the previous list, once", () => {
    const before = [job("a", "running", 1), job("b", "running", 2), job("c", "succeeded", 0)];
    const after = [
      job("a", "succeeded", 1),
      job("b", "failed", 2),
      job("c", "succeeded", 0),
      job("d", "cancelled", 3),
    ];
    expect(jobEndings(jobStatuses(before), after).map((ended) => ended.id)).toEqual(["a", "b", "d"]);
    expect(jobEndings(jobStatuses(after), after)).toEqual([]);
  });

  it("announces nothing while the list loads", () => {
    expect(jobEndings(undefined, [job("a", "succeeded", 1)])).toEqual([]);
  });
});
