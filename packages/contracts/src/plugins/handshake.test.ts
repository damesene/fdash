import { describe, expect, it } from "vitest";
import { missingCapabilities, PLUGIN_CAPABILITIES, WITHDRAWN_PLUGIN_CAPABILITIES } from "./handshake.ts";
import { CapabilityNameSchema } from "./manifest.ts";

describe("plugin handshake", () => {
  it("names the capabilities a plugin needs but the host lacks, unknown ones included", () => {
    const host = { capabilities: [...PLUGIN_CAPABILITIES] };
    expect(missingCapabilities(host, { requires: ["vfs.provider", "kv.global", "files.read"] })).toEqual([]);
    expect(
      missingCapabilities({ capabilities: ["commands"] }, { requires: ["commands", "archive.write"] }),
    ).toEqual(["archive.write"]);
  });

  it("only appends capability names, so earlier names keep their meaning", () => {
    expect(PLUGIN_CAPABILITIES.slice(0, 8)).toEqual([
      "commands",
      "columns",
      "tasks",
      "kv.global",
      "kv.user",
      "vfs.provider",
      "operation.streams",
      "frame.v1",
    ]);
  });

  it("offers only names that a manifest may use", () => {
    for (const name of PLUGIN_CAPABILITIES)
      expect(CapabilityNameSchema.safeParse(name).success, name).toBe(true);
  });

  it("names an offered replacement for every withdrawn capability", () => {
    for (const [withdrawn, replacement] of Object.entries(WITHDRAWN_PLUGIN_CAPABILITIES)) {
      expect(PLUGIN_CAPABILITIES).toContain(withdrawn);
      expect(PLUGIN_CAPABILITIES).toContain(replacement);
      expect(replacement).not.toBe(withdrawn);
      expect(replacement in WITHDRAWN_PLUGIN_CAPABILITIES).toBe(false);
    }
  });
});
