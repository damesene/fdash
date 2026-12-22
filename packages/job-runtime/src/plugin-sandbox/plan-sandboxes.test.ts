import type { MountSource } from "@fdash-app/application";
import { parseEntryName, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { scriptedSandbox, timers } from "../test-support/scripted-sandbox.ts";
import { PlanSandboxes } from "./plan-sandboxes.ts";

const job = {
  plugins: [
    {
      id: "zip",
      version: "1.0.0",
      directory: "/plugins/zip",
      serverEntry: "dist/server.js",
      providers: ["zip.zip"],
      operationOutputs: { pack: "file" as const },
    },
  ],
  sandbox: { entry: "/app/plugin-host.js", runtimeArgs: [], readPaths: ["/app"] },
  hello: { hostVersion: "test", sdkVersions: ["0.1.0"], capabilities: ["vfs.provider"] },
  caller: { userId: "owner", displayName: "Owner" },
};

const source: MountSource = {
  size: 0,
  read: async () => {
    throw new Error("not read in these tests");
  },
} as unknown as MountSource;

function sandboxes(helloReply: { sdkVersion: string; requires: string[]; uses: string[] }) {
  const box = scriptedSandbox(() => ({ tag: "file", val: { size: 1 } }), helloReply);
  const sandboxes = new PlanSandboxes(job, {
    spawn: box.spawn,
    ...timers,
    signal: new AbortController().signal,
    log: () => undefined,
  });
  const stat = () =>
    sandboxes.call(
      "zip",
      { method: "vfs.stat", mount: { id: 1, source }, path: [unwrap(parseEntryName("a.txt"))] },
      { id: "owner", displayName: "Owner" },
    );
  return { box, stat };
}

describe("plan sandboxes", () => {
  it("starts a plugin's sandbox without writes, network or children, in the worker's group", async () => {
    const { box, stat } = sandboxes({ sdkVersion: "0.1.0", requires: ["vfs.provider"], uses: [] });
    await stat();
    expect(box.specs[0]).toMatchObject({
      sameGroup: true,
      permissions: { fsRead: ["/app", "/plugins/zip"], fsWrite: [], allowNetwork: false },
    });
  });

  // The same rule as a plugin host's (M5-5): a plugin refused there runs no provider or operation.
  it("refuses a plugin built against an SDK line this fdash does not implement", async () => {
    const { box, stat } = sandboxes({ sdkVersion: "0.2.0", requires: [], uses: [] });
    expect(await stat()).toMatchObject({
      ok: false,
      error: { code: "PLUGIN_ERROR", details: { pluginId: "zip", reason: "handshake" } },
    });
    expect(box.signals).toEqual(["SIGKILL"]);
  });

  it("refuses a plugin that requires a capability jobs do not offer", async () => {
    const { stat } = sandboxes({ sdkVersion: "0.1.0", requires: ["vfs.provider", "columns"], uses: [] });
    expect(await stat()).toMatchObject({
      ok: false,
      error: {
        message: "The plugin cannot run here: Requires capabilities this fdash does not offer: columns",
      },
    });
  });
});
