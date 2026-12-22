import { PLUGIN_CAPABILITIES, WITHDRAWN_PLUGIN_CAPABILITIES } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { OFFERED_CAPABILITIES } from "./plugin-dependencies.ts";

describe("offered plugin capabilities", () => {
  // Derived from the contract's list, so a new capability cannot be forgotten here (M5-20).
  it("offers every capability of the plugin runtime except those not implemented yet, withdrawn or granted per process", () => {
    expect(OFFERED_CAPABILITIES).toEqual(
      PLUGIN_CAPABILITIES.filter(
        (capability) => !(capability in WITHDRAWN_PLUGIN_CAPABILITIES) && capability !== "wasm.threads",
      ),
    );
    // Only the pool grants it, to a trusted built-in's host (ADR-0034).
    expect(OFFERED_CAPABILITIES).not.toContain("wasm.threads");
    expect(OFFERED_CAPABILITIES).toContain("renditions");
    expect(OFFERED_CAPABILITIES).toContain("frame.v2");
    expect(OFFERED_CAPABILITIES).not.toContain("frame.v1");
    expect(OFFERED_CAPABILITIES).toContain("columns");
    expect(OFFERED_CAPABILITIES).toContain("forms");
    expect(OFFERED_CAPABILITIES).toContain("frame.viewer.showing");
  });
});
