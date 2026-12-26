import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type JobDto,
  type JobReportDto,
  JobReportSchema,
  ListPluginsResponseSchema,
  type PluginCommandResultDto,
  PluginCommandResultSchema,
  type PluginDto,
  pluginRuntime,
  type VfsPathDto,
} from "@fdash-app/contracts";
import { expect } from "vitest";
import type { TestedCore } from "./core.ts";
import { change, inMedia, jobIn, makePlan, submit, succeeded } from "./requests.ts";
import { REPOSITORY } from "./target.ts";

const { PLUGIN_API_VERSION } = pluginRuntime;

/** The formats of a plugin's server code. */
export const PLUGIN_RUNTIMES = ["js", "wasm"] as const;

/** What both forms of the plugin do: commands, and tasks that a command starts. */
const TWIN_COMMANDS = [
  ...["echo", "crash", "hang"],
  ...["sizes", "plan", "retag", "ask", "crash", "hang"].map((task) => `start-${task}`),
];

interface AddedPlugin {
  readonly commands?: readonly string[];
  readonly fs?: "none" | "read";
  readonly network?: readonly string[];
  /** The fields of its settings, as a form's schema has them. */
  readonly settings?: Readonly<Record<string, object>>;
  /** Capabilities beyond the first ones. */
  readonly uses?: readonly string[];
  /** Described screens, by their names. */
  readonly screens?: readonly string[];
  /** Other code than the current one, relative to the repository. */
  readonly code?: string;
  /** The version of the plugin API it was made for; the current one by default. */
  readonly api?: string;
}

/**
 * Adds a plugin with `commands` ({@link TWIN_COMMANDS} by default) to the built-in ones, for `CoreSetup.prepare`:
 * the plugin `tasks` of the suite under another id, or its counterpart in Rust (`tooling/wasm-test-plugin`).
 */
export async function addPlugin(
  plugins: string,
  id: string,
  runtime: (typeof PLUGIN_RUNTIMES)[number],
  {
    commands = TWIN_COMMANDS,
    fs = "read",
    network = [],
    uses = [],
    screens = [],
    settings,
    ...made
  }: AddedPlugin = {},
): Promise<void> {
  const folder = join(plugins, id);
  await mkdir(folder, { recursive: true });
  const [entry, current] =
    runtime === "wasm"
      ? [{ server: "plugin.wasm", runtime }, "tooling/wasm-test-plugin/plugin.wasm"]
      : [{ server: "server.js" }, "tooling/conformance/plugins/tasks/server.js"];
  await copyFile(join(REPOSITORY, made.code ?? current), join(folder, entry.server));
  const command = (name: string) => ({ id: `${id}.${name}`, title: name, placements: ["palette"] });
  // The one operation of both is started by the command `make`.
  const makes = commands.includes("make");
  const operations = makes ? [{ id: "make", title: "Make", output: "directory" }] : [];
  const manifest = {
    ...{ id, name: id, version: "1.0.0", api: `^${made.api ?? PLUGIN_API_VERSION}`, entry },
    capabilities: { requires: [], uses: makes ? [...uses, "operation.streams"] : uses },
    permissions: { fs, network },
    contributes: {
      ...{ commands: commands.map(command), operations },
      ...(screens.length === 0
        ? {}
        : { screens: screens.map((name) => ({ id: `${id}.${name}`, title: name })) }),
      ...(settings === undefined ? {} : { settings: { type: "object", properties: settings } }),
    },
  };
  await writeFile(join(folder, "manifest.json"), JSON.stringify(manifest));
}

/** The plugin as the list of plugins has it. */
export async function pluginOf(core: TestedCore, id: string): Promise<PluginDto | undefined> {
  const response = await core.request("/plugins");
  expect(response.status).toBe(200);
  const { plugins } = ListPluginsResponseSchema.parse(await response.json());
  return plugins.find((plugin) => plugin.id === id);
}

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
  succeeded(done);
  return done;
}

/** Copies the item into a folder of `media` with a job and waits until it is there. */
export async function copyInto(core: TestedCore, source: VfsPathDto, ...folder: string[]): Promise<void> {
  const copy = { kind: "copy", sources: [source], targetDir: inMedia(...folder), conflictPolicy: "ask" };
  await carryOut(core, (await makePlan(core, "transfer", copy)).id);
}
