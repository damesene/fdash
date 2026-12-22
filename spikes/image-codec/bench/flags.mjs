import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The spike folder stands for both the application folder and the plugin's folder. */
export const spikeDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The flags fdash gives a plugin host and a job's plugin sandbox (ForkProcessLauncher
 * `permissionArgs`, ForkPluginHostPool and plan-sandboxes): read access to the application and the
 * plugin folder, no writes, no network (a host may get --allow-net when its manifest asks), no
 * child processes, no worker threads, no extra runtime arguments.
 */
export const sandboxFlags = ["--permission", `--allow-fs-read=${spikeDir}`];
