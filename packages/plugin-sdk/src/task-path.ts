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

/** A path of a task as fdash's user interface has it. */
export function pagePath({ rootId, mounts, segments }: pluginRuntime.VfsPath): PagePath {
  const textOf = (segment: pluginRuntime.PathSegment) =>
    segment.tag === "text" ? segment.val : { bytes: segment.val };
  let mount: PagePath["mount"];
  for (const { source, providerId } of mounts)
    mount = {
      providerId,
      source: { rootId, segments: source.map(textOf), ...(mount === undefined ? {} : { mount }) },
    };
  return { rootId, segments: segments.map(textOf), ...(mount === undefined ? {} : { mount }) };
}

/**
 * A text that says which file a path means, the same for the same file: for `rowKey`, for `kv`, and to compare two paths, which
 * are objects. fdash's own files have it as `key`.
 */
export const fileKey = ({ rootId, mounts, segments }: pluginRuntime.VfsPath): string =>
  JSON.stringify([
    rootId,
    ...mounts.map(({ source, providerId }) => [providerId, ...source.map(keyOfName)]),
    segments.map(keyOfName),
  ]);

const keyOfName = ({ tag, val }: pluginRuntime.PathSegment) => (tag === "text" ? val : { bytes: val });
