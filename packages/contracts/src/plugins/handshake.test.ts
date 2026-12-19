import { describe, expect, it } from "vitest";
import {
  missingCapabilities,
  PLUGIN_CAPABILITIES,
  PluginHelloReplySchema,
  PluginHostHelloSchema,
} from "./handshake.ts";
import { PluginHostCallParamsSchema } from "./rpc.ts";

describe("plugin handshake", () => {
  const hello = {
    type: "hello",
    hostVersion: "2026.12.19",
    sdkVersions: ["0.1.0"],
    capabilities: [...PLUGIN_CAPABILITIES],
  };

  it("exchanges versions and capabilities", () => {
    expect(PluginHostHelloSchema.parse(hello)).toEqual(hello);
    const reply = { type: "helloReply", sdkVersion: "0.1.0", requires: ["vfs.provider"], uses: ["kv.user"] };
    expect(PluginHelloReplySchema.parse(reply)).toEqual(reply);
  });

  it("names the capabilities a plugin needs but the host lacks, unknown ones included", () => {
    expect(missingCapabilities(hello, { requires: ["vfs.provider", "kv.global"] })).toEqual([]);
    expect(
      missingCapabilities({ capabilities: ["commands"] }, { requires: ["commands", "archive.write"] }),
    ).toEqual(["archive.write"]);
  });

  it("puts the caller into every call to a plugin", () => {
    const call = { pluginId: "acme-zip", caller: { userId: "owner", displayName: "Owner" }, args: { a: 1 } };
    expect(PluginHostCallParamsSchema.parse(call)).toEqual(call);
    expect(PluginHostCallParamsSchema.safeParse({ pluginId: "acme-zip" }).success).toBe(false);
  });
});
