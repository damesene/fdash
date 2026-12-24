import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pluginNode } from "./plugin-node.ts";

describe("pluginNode", () => {
  const env = { FDASH_NODE: "asked", npm_node_execpath: "pnpm's" };

  it("is the packaged one, whatever the environment asks for", () => {
    const folder = join("resources", "node");
    expect(pluginNode({ env, platform: "win32", resources: "resources" })).toEqual({
      executable: join(folder, "node.exe"),
    });
    expect(pluginNode({ env, platform: "linux", resources: "resources" })).toEqual({
      executable: join(folder, "node"),
      libraries: join(folder, "lib"),
    });
  });

  it("is in development the one asked for, else pnpm's, and says so when there is none", () => {
    const development = { platform: "linux", resources: undefined } as const;
    expect(pluginNode({ ...development, env })).toEqual({ executable: "asked" });
    expect(pluginNode({ ...development, env: { npm_node_execpath: "pnpm's" } })).toEqual({
      executable: "pnpm's",
    });
    expect(() => pluginNode({ ...development, env: {} })).toThrow("Set FDASH_NODE");
  });
});
