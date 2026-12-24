import { join } from "node:path";

/** The Node that runs JavaScript plugins under the Rust core (ADR-0041); never Electron's executable. */
export interface PluginNode {
  readonly executable: string;
  /** The folder of the libraries it needs besides the system's, on Linux in a packaged app. */
  readonly libraries?: string;
}

export interface PluginNodeInputs {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
  /** The `resources` folder of a packaged app; undefined in development. */
  readonly resources: string | undefined;
}

/**
 * The one a packaged app brings (`resources/node`, tooling/desktop/stage-node.mjs) and nothing else. In development
 * the one `FDASH_NODE` names, else the one that runs pnpm.
 */
export function pluginNode({ env, platform, resources }: PluginNodeInputs): PluginNode {
  if (resources === undefined) {
    const executable = env.FDASH_NODE ?? env.npm_node_execpath;
    if (executable !== undefined) return { executable };
    throw new Error("Set FDASH_NODE to the Node executable that runs plugins, or start the app with pnpm");
  }
  const folder = join(resources, "node");
  if (platform === "win32") return { executable: join(folder, "node.exe") };
  return { executable: join(folder, "node"), libraries: join(folder, "lib") };
}
