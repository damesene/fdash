import { openLinuxSampler } from "./linux-process-tree.ts";
import type { ProcessSampler } from "./process-tree.ts";
import { openWindowsSampler } from "./windows-process-tree.ts";

/** The sampler of this operating system; undefined where there is none (memory and CPU are not reported). */
export async function openProcessSampler(
  platform: NodeJS.Platform = process.platform,
): Promise<ProcessSampler | undefined> {
  if (platform === "linux") return openLinuxSampler();
  if (platform === "win32") return openWindowsSampler();
  return undefined;
}
