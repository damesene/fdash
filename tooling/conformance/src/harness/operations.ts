import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import {
  type ConflictPolicyDto,
  type JobDto,
  type PlanDto,
  type PluginCommandResultDto,
  PluginCommandResultSchema,
  type VfsPathDto,
} from "@fdash-app/contracts";
import { expect } from "vitest";
import type { TestedCore } from "./core.ts";
import { runCommand } from "./plugins.ts";
import { change, submit } from "./requests.ts";

/** An operation of a plan, with paths outside mounted files. */
export type TestOperation =
  | { readonly type: "copy" | "move"; readonly from: VfsPathDto; readonly to: VfsPathDto }
  | { readonly type: "delete" | "mkdir"; readonly path: VfsPathDto }
  | { readonly type: "writeFile"; readonly path: VfsPathDto; readonly text: string }
  | EditOperation;

/** The first `length` bytes of a file replaced by `text`. */
export interface EditOperation {
  readonly type: "editFile";
  readonly path: VfsPathDto;
  readonly expected: {
    readonly size: number;
    readonly mtimeMs: number;
    readonly parts: readonly { readonly offset: number; readonly length: number; readonly sha256: string }[];
  };
  readonly text: string;
}

/** The edit that replaces the first `length` bytes of a file of the disk, as it is now, by `text`. */
export async function editOf(
  file: string,
  path: VfsPathDto,
  length: number,
  text: string,
): Promise<EditOperation> {
  const [content, { size, mtimeMs }] = [await readFile(file), await stat(file)];
  const sha256 = createHash("sha256").update(content.subarray(0, length)).digest("hex");
  const expected = { size, mtimeMs: Math.floor(mtimeMs), parts: [{ offset: 0, length, sha256 }] };
  return { type: "editFile", path, expected, text };
}

/** A path in its wire form: the root, then the names (`at("media", "in", "a.txt")`). */
export const at = (rootId: string, ...segments: string[]): VfsPathDto => ({ rootId, segments });

/** The path as a plugin gives it. */
const ofPlugin = ({ rootId, segments }: VfsPathDto) => ({
  rootId,
  mounts: [],
  segments: segments.map((val) => ({ tag: "text", val })),
});

function operationOfPlugin(operation: TestOperation) {
  switch (operation.type) {
    case "copy":
    case "move":
      return { tag: operation.type, val: { from: ofPlugin(operation.from), to: ofPlugin(operation.to) } };
    case "delete":
    case "mkdir":
      return { tag: operation.type, val: { path: ofPlugin(operation.path) } };
    case "editFile": {
      const { expected, text } = operation;
      const [{ length }] = expected.parts as [{ length: number }];
      const pieces = [
        { tag: "new", val: { tag: "text", val: text } },
        { tag: "old", val: { offset: length, length: expected.size - length } },
      ];
      const changes = [{ label: "Beginning", after: text }];
      const val = { path: ofPlugin(operation.path), expected, pieces, changes, keepTime: false };
      return { tag: "editFile", val };
    }
    case "writeFile":
      return {
        tag: "writeFile",
        val: { path: ofPlugin(operation.path), content: { tag: "text", val: operation.text } },
      };
  }
}

/** Answers the form of the plugin `plans` with the plan and returns what the core makes of it. */
export async function propose(
  core: TestedCore,
  operations: readonly TestOperation[],
  conflictPolicy: ConflictPolicyDto,
): Promise<PlanDto> {
  const { form } = await runCommand(core, "form", "plans.propose");
  const plan = { title: "Proposed", operations: operations.map(operationOfPlugin), conflictPolicy };
  const values = { plan: JSON.stringify(plan) };
  const response = await change(core, "POST", `/plugins/plans/forms/${form.id}`, { values });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const result: PluginCommandResultDto = PluginCommandResultSchema.parse(JSON.parse(text));
  if (result.type !== "plan") throw new Error(`The answer to the form is '${result.type}'`);
  return result.plan;
}

/** Starts a job with exactly these operations; the core must have the plugins of the suite. */
export async function submitOperations(
  core: TestedCore,
  operations: readonly TestOperation[],
  conflictPolicy: ConflictPolicyDto = "ask",
): Promise<JobDto> {
  return submit(core, (await propose(core, operations, conflictPolicy)).id);
}
