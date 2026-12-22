import { pluginRuntime } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { PLUGIN_API_VERSION } from "./version.ts";

describe("plugin SDK version", () => {
  it("is the version of the WIT package it is generated from (ADR-0023)", () => {
    expect(PLUGIN_API_VERSION).toBe(pluginRuntime.PLUGIN_RUNTIME_VERSION);
  });
});
