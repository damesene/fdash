import { formatPathText, type VfsPathDto } from "@fdash-app/contracts";
import { type BenchContext, vfsPath } from "./scenario.ts";

export const RENDITIONS_PLUGIN = "renditions";

/** The longer edge of a list's thumbnail, a size the core makes as it is. */
export const THUMBNAIL_EDGE = 128;

/**
 * Why the core cannot run a scenario of this plugin: it is not there, not built or switched off. Undefined when it
 * can, and also for one that is built but does not work: its scenario then fails and shows it.
 */
export async function missingPlugin(context: BenchContext, id: string): Promise<string | undefined> {
  const { plugins } = await context.api.call("listPlugins");
  const plugin = plugins.find((candidate) => candidate.id === id);
  if (plugin === undefined) return `the core has no '${id}' plugin (build plugins/${id} first)`;
  if (plugin.status === "disabled") return `the '${id}' plugin is disabled`;
  const { status, reason = "" } = plugin;
  return status === "failed" && reason.endsWith(" is missing")
    ? `${reason} (build plugins/${id} first)`
    : undefined;
}

/** Ends the plugin's process: the next call starts another. */
export async function endPluginProcess(context: BenchContext, id: string): Promise<void> {
  await context.api.call("disablePlugin", { params: { id } });
  await context.api.call("enablePlugin", { params: { id } });
}

export function pluginCommand(
  context: BenchContext,
  id: string,
  commandId: string,
  selection: readonly VfsPathDto[],
) {
  return context.api.call("invokePluginCommand", {
    params: { id, commandId },
    body: { selection: [...selection], cwd: vfsPath(context.roots.a), layout: "dual", pointer: "fine" },
  });
}

/** Runs a command that answers a plan, as a job, to its end. */
export async function runPluginPlan(
  context: BenchContext,
  id: string,
  commandId: string,
  selection: readonly VfsPathDto[],
): Promise<void> {
  const result = await pluginCommand(context, id, commandId, selection);
  if (result.type !== "plan") throw new Error(`${commandId} answered '${result.type}', not a plan`);
  await runToEnd(context, result.plan.id);
}

export async function runToEnd(context: BenchContext, planId: string): Promise<void> {
  const job = await context.api.call("submitJob", { body: { planId } });
  await context.events.waitForJob(job.id, context.jobTimeoutMs);
}

export interface Thumbnail {
  readonly path: string;
  readonly bytes: number;
  readonly type: string | null;
}

/** Makes the thumbnails of these files as a list does: their tokens at once, then `parallel` pictures at a time. */
export async function makeThumbnails(
  context: BenchContext,
  paths: readonly VfsPathDto[],
  parallel: number,
): Promise<Thumbnail[]> {
  const { items } = await context.api.call("fileHints", {
    body: { items: paths.map((path) => ({ path, rendition: true })), edge: THUMBNAIL_EDGE },
  });
  const made: Thumbnail[] = [];
  const waiting = items.entries();
  const reader = async (): Promise<void> => {
    for (const [index, item] of waiting) {
      const path = formatPathText(paths[index] as VfsPathDto);
      const { state, token } = item.rendition ?? {};
      if (state !== "available" || token === undefined)
        throw new Error(`${path}: the thumbnail is '${state ?? "missing"}', not still to be made`);
      const response = await fetch(context.api.url("renditionContent", { query: { token } }));
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status} ${await response.text()}`);
      const { byteLength } = await response.arrayBuffer();
      made.push({ path, bytes: byteLength, type: response.headers.get("content-type") });
    }
  };
  await Promise.all(Array.from({ length: parallel }, reader));
  return made.sort((a, b) => (a.path < b.path ? -1 : 1));
}
