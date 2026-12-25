import type { pluginRuntime } from "@fdash-app/contracts";
import type { FrameFile } from "./page-api.ts";

type PagePath = FrameFile["path"];

const nameOf = (segment: PagePath["segments"][number]): pluginRuntime.PathSegment =>
  typeof segment === "string" ? { tag: "text", val: segment } : { tag: "bytes", val: segment.bytes };

/**
 * A path a page has (`page.files`, `page.file`) in the form the plugin's server code uses (`t.files`, the
 * operations of a plan), for the input of a task (plugin API 0.6). The other way round there is nothing to do: a page
 * does not read files by the paths of a task.
 */
export function taskPath({ rootId, mount, segments }: PagePath): pluginRuntime.VfsPath {
  const mounts: pluginRuntime.MountStep[] = [];
  let step = mount;
  while (step !== undefined) {
    mounts.unshift({ source: step.source.segments.map(nameOf), providerId: step.providerId });
    step = step.source.mount;
  }
  return { rootId, mounts, segments: segments.map(nameOf) };
}
