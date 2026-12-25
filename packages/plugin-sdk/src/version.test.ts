import { pluginRuntime } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { PLUGIN_API_VERSION } from "./version.ts";

describe("the plugin API version of the SDK", () => {
  it("is the version of the WIT package it is generated from (ADR-0023)", () => {
    expect(PLUGIN_API_VERSION).toBe(pluginRuntime.PLUGIN_API_VERSION);
  });
});
