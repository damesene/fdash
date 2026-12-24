import {
  type JobDto,
  type JobReportDto,
  JobReportSchema,
  type PluginCommandResultDto,
  PluginCommandResultSchema,
  type VfsPathDto,
} from "@fdash-app/contracts";
import { expect } from "vitest";
import type { TestedCore } from "./core.ts";
import { change, inMedia, jobIn, makePlan, submit } from "./requests.ts";

/** Runs the command `<plugin>.<name>` as the web app does, whatever it answers. */
export function sendCommand(
  core: TestedCore,
  command: string,
  selection: readonly VfsPathDto[] = [],
  cwd: VfsPathDto = inMedia(),
): Promise<Response> {
  const [plugin] = command.split(".");
  const context = { selection, cwd, layout: "dual", pointer: "fine" };
  return change(core, "POST", `/plugins/${plugin}/commands/${command}`, context);
}

/** What the client does after the command, which must be of `type`. */
export async function runCommand<T extends PluginCommandResultDto["type"]>(
  core: TestedCore,
  type: T,
  ...command: [command: string, selection?: readonly VfsPathDto[], cwd?: VfsPathDto]
): Promise<Extract<PluginCommandResultDto, { type: T }>> {
  const response = await sendCommand(core, ...command);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const result = PluginCommandResultSchema.parse(JSON.parse(text));
  expect(result.type).toBe(type);
  return result as Extract<PluginCommandResultDto, { type: T }>;
}

export async function reportOf(core: TestedCore, jobId: string): Promise<JobReportDto> {
  const response = await core.request(`/jobs/${jobId}/report`);
  expect(response.status).toBe(200);
  return JobReportSchema.parse(await response.json());
}

/** Submits the plan and answers its job once it ended well. */
export async function carryOut(core: TestedCore, planId: string): Promise<JobDto> {
  const done = await jobIn(core, (await submit(core, planId)).id, "succeeded", "failed");
  expect(done.status, JSON.stringify(done.error)).toBe("succeeded");
  return done;
}

/** Copies the item into a folder of `media` with a job and waits until it is there. */
export async function copyInto(core: TestedCore, source: VfsPathDto, ...folder: string[]): Promise<void> {
  const copy = { kind: "copy", sources: [source], targetDir: inMedia(...folder), conflictPolicy: "ask" };
  await carryOut(core, (await makePlan(core, "transfer", copy)).id);
}
