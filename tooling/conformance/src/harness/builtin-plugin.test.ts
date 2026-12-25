import { describe, expect, it } from "vitest";
import { addBuiltinPlugin, builtinPlugins } from "./builtin-plugin.ts";

describe("the built-in plugins of the conformance cases", () => {
  it("are those the chosen files are named after", () => {
    const files = [
      "tooling/conformance/src/cases/builtin-archive-zip.conformance.ts",
      "tooling\\conformance\\src\\cases\\builtin-renditions.conformance.ts",
      "tooling/conformance/src/cases/intruder.conformance.ts",
    ];
    expect(builtinPlugins(files.join("\n"))).toEqual(["archive-zip", "renditions"]);
    expect(builtinPlugins(files.slice(2).join("\n"))).toEqual([]);
  });

  it("are refused when this run did not build them", async () => {
    await expect(addBuiltinPlugin("nowhere", "archive-zip")).rejects.toThrow("pnpm test:conformance");
  });
});
