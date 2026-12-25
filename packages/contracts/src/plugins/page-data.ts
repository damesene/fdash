import { z } from "zod";
import { type CheckedJson, checkJson } from "./checked-json.ts";

/** The most a page may give a task, as JSON text in UTF-8: a list of thousands of paths. */
export const TASK_INPUT_MAX_BYTES = 4 * 1024 * 1024;

/** Checks the input of `task.start` where it comes in: the page's own side and fdash's side of the frame. */
export function checkTaskInput(value: unknown): CheckedJson {
  return checkJson(value, { maxBytes: TASK_INPUT_MAX_BYTES, name: "The task's input" });
}

/** A name in a plugin's store (`t.kv`, `frame.kv`), as the core counts it. */
export const PageDataKeySchema = z.string().min(1).max(256);

/** The most one entry of a plugin's store may hold, as JSON text in UTF-8. */
export const PAGE_DATA_MAX_BYTES = 64 * 1024;

/** Checks the value of `kv.set` where it comes in, as {@link checkTaskInput} does. */
export function checkPageData(value: unknown): CheckedJson {
  return checkJson(value, { maxBytes: PAGE_DATA_MAX_BYTES, name: "The value" });
}
