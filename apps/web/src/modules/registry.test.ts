import { ENABLED_MODULES } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { withModuleStrings } from "./module-strings.ts";
import { enabledWebModules } from "./registry.ts";
import type { WebModule } from "./web-module.ts";

const probe: WebModule = {
  id: "probe",
  strings: { commands: { probe: { run: "Run probe" } }, probe: { label: "Probe" } },
  create: () => ({ subscribe: () => () => undefined }),
};

describe("the app's module registry", () => {
  it("runs the app's half of every module web-core switches on", () => {
    expect(enabledWebModules().map((module) => module.id)).toEqual(ENABLED_MODULES.ids);
  });

  it("runs nothing of a module switched off: no commands, keys, input or strings", () => {
    expect(enabledWebModules({ probe }, () => false)).toEqual([]);
    expect(enabledWebModules({ probe }, (id) => id === "probe")).toEqual([probe]);
  });

  it("merges the strings of the modules that run into the dictionary", () => {
    const base = { commands: { view: { refresh: "Refresh" } }, panel: { left: "Left" } };
    expect(withModuleStrings(base, [probe])).toEqual({
      commands: { view: { refresh: "Refresh" }, probe: { run: "Run probe" } },
      panel: { left: "Left" },
      probe: { label: "Probe" },
    });
    expect(withModuleStrings(base, [])).toEqual(base);
  });
});
