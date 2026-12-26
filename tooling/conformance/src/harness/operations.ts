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
    readonly parts: readonly [{ readonly offset: number; readonly length: number; readonly sha256: string }];
  };
  readonly text: string;
  /** The whole new file; without it, `text` stands for the checked part. `null` is `text`. */
  readonly pieces?: readonly (null | { readonly offset: number; readonly length: number })[];
  readonly keepTime?: true;
}

/**
 * The size of a file and its time in whole milliseconds, rounded down as the core does. Of `mtimeMs` as a number that
 * is not certain: it has no room for the last 100 ns of a millisecond and is rounded up to the next one.
 */
async function sizeAndTime(
  file: string | Buffer,
): Promise<{ readonly size: number; readonly mtimeMs: number }> {
  const { size, mtimeNs } = await stat(file, { bigint: true });
  return { size: Number(size), mtimeMs: Number(mtimeNs / 1_000_000n) };
}

/** The edit that replaces the first `length` bytes of a file of the disk, as it is now, by `text`. */
export async function editOf(
  file: string | Buffer,
  path: VfsPathDto,
  length: number,
  text: string,
): Promise<EditOperation> {
  const [content, { size, mtimeMs }] = [await readFile(file), await sizeAndTime(file)];
  const sha256 = createHash("sha256").update(content.subarray(0, length)).digest("hex");
  const parts = [{ offset: 0, length, sha256 }] as const;
  return { type: "editFile", path, expected: { size, mtimeMs, parts }, text };
}

/**
 * The edit that puts `text` at `offset` of a file and takes as many of the zeros at `padding` away, so that the
 * file keeps its size, its time and what the plan checks of it: nothing but the content tells it from the old one.
 */
export async function editIntoPadding(
  file: string,
  path: VfsPathDto,
  text: string,
  { offset, padding }: { readonly offset: number; readonly padding: number },
): Promise<EditOperation> {
  const { size, mtimeMs } = await sizeAndTime(file);
  const { length } = Buffer.from(text);
  const sha256 = createHash("sha256").update(Buffer.alloc(length)).digest("hex");
  const parts = [{ offset: padding, length, sha256 }] as const;
  const rest = padding + length;
  const pieces = [
    { offset: 0, length: offset },
    null,
    { offset, length: padding - offset },
    { offset: rest, length: size - rest },
  ];
  const expected = { size, mtimeMs, parts };
  return { type: "editFile", path, expected, text, pieces, keepTime: true };
}

/** A path in its wire form: the root, then the names (`at("media", "in", "a.txt")`). */
export const at = (rootId: string, ...segments: string[]): VfsPathDto => ({ rootId, segments });

const segmentsOfPlugin = (segments: VfsPathDto["segments"]) =>
  segments.map((name) =>
    typeof name === "string" ? { tag: "text", val: name } : { tag: "bytes", val: name.bytes },
  );

/** The path as a plugin gives it. */
function ofPlugin({ rootId, mount, segments }: VfsPathDto): {
  readonly rootId: string;
  readonly mounts: readonly object[];
  readonly segments: readonly object[];
} {
  if (mount === undefined) return { rootId, mounts: [], segments: segmentsOfPlugin(segments) };
  const { providerId } = mount;
  const source = ofPlugin(mount.source);
  const mounts = [...source.mounts, { source: source.segments, providerId }];
  return { rootId, mounts, segments: segmentsOfPlugin(segments) };
}

function operationOfPlugin(operation: TestOperation) {
  switch (operation.type) {
    case "copy":
    case "move":
      return { tag: operation.type, val: { from: ofPlugin(operation.from), to: ofPlugin(operation.to) } };
    case "delete":
    case "mkdir":
      return { tag: operation.type, val: { path: ofPlugin(operation.path) } };
    case "editFile": {
      const { expected, text, keepTime = false } = operation;
      const [{ length }] = expected.parts;
      const whole = operation.pieces ?? [null, { offset: length, length: expected.size - length }];
      const pieces = whole.map((old) =>
        old === null ? { tag: "new", val: { tag: "text", val: text } } : { tag: "old", val: old },
      );
      const changes = [{ label: "Beginning", after: text }];
      const val = { path: ofPlugin(operation.path), expected, pieces, changes, keepTime };
      return { tag: "editFile", val };
    }
    case "writeFile":
      return {
        tag: "writeFile",
        val: { path: ofPlugin(operation.path), content: { tag: "text", val: operation.text } },
      };
  }
}

/** Answers the form of the plugin `plans` with the plan, whatever the core makes of it. */
export async function sendPlan(
  core: TestedCore,
  operations: readonly TestOperation[],
  conflictPolicy: ConflictPolicyDto = "ask",
): Promise<Response> {
  const { form } = await runCommand(core, "form", "plans.propose");
  const plan = { title: "Proposed", operations: operations.map(operationOfPlugin), conflictPolicy };
  const values = { plan: JSON.stringify(plan) };
  return change(core, "POST", `/plugins/plans/forms/${form.id}`, { values });
}

/** Proposes the plan and answers it as the user sees it before the job. */
export async function propose(
  core: TestedCore,
  operations: readonly TestOperation[],
  conflictPolicy: ConflictPolicyDto,
): Promise<PlanDto> {
  const response = await sendPlan(core, operations, conflictPolicy);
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
