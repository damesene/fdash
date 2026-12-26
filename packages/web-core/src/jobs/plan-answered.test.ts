import type { JobDto } from "@fdash-app/contracts";
import { expect, it } from "vitest";
import { planAnswered } from "./plan-answered.ts";

const task = { id: "task", result: { planId: "p" } } as JobDto;
const other = { id: "other" } as JobDto;

it("tells a plan that runs, and one whose task is gone", () => {
  expect(planAnswered([task], [task, other], "p")).toBeUndefined();
  expect(planAnswered([task], [task, { id: "p" } as JobDto], "p")).toBe("started");
  expect(planAnswered([task], [other], "p")).toBe("discarded");
  // A command proposed it: no job tells of it.
  expect(planAnswered([other], [other], "p")).toBeUndefined();
});
