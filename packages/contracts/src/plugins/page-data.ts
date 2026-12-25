import { type CheckedJson, checkJson } from "./checked-json.ts";

/** The most a page may give a task, as JSON text in UTF-8: a list of thousands of paths. */
export const TASK_INPUT_MAX_BYTES = 4 * 1024 * 1024;

/** Checks the input of `task.start` where it comes in: the page's own side and fdash's side of the frame. */
export function checkTaskInput(value: unknown): CheckedJson {
  return checkJson(value, { maxBytes: TASK_INPUT_MAX_BYTES, name: "The task's input" });
}
